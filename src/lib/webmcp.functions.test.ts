import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseBentoWebMcpReadInput,
  sanitizeBentoWebMcpReadResult,
  runBentoWebMcpRead,
  runBentoWebMcpWrite,
} from "./webmcp.functions";

const parity = vi.hoisted(() => ({
  from: vi.fn(),
  middleware: vi.fn(),
  operations: {
    mutateNewsletter: vi.fn(),
    mutateProduct: vi.fn(),
    mutatePage: vi.fn(),
    mutateCommunity: vi.fn(),
    getCommunityWorkspace: vi.fn(),
  },
}));
vi.mock("./mcp.server", () => ({ defaultBentoMcpOperations: parity.operations }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: { authenticated: true },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (input: unknown) => input;
    const builder = {
      middleware: (middleware: unknown) => {
        parity.middleware(middleware);
        return builder;
      },
      validator: (validator: typeof validate) => {
        validate = validator;
        return builder;
      },
      handler: (handler: (input: unknown) => unknown) => (input: { data: unknown }) =>
        Promise.resolve().then(() =>
          handler({
            data: validate(input.data),
            context: { userId: "authenticated-owner", supabase: { from: parity.from } },
          }),
        ),
    };
    return builder;
  },
}));

describe("WebMCP read input validation", () => {
  it.each([
    ["list_social_accounts", { provider: "myspace" }],
    ["list_social_posts", { status: "queued" }],
    ["get_analytics_workspace", { range: "365d" }],
    ["get_community_workspace", { productId: "not-a-uuid" }],
    ["list_products", { limit: 0 }],
    ["list_bookings", { limit: 101 }],
    ["list_pages", { unexpected: true }],
  ] as const)("rejects invalid %s input", (operation, input) => {
    expect(() => parseBentoWebMcpReadInput(operation, input)).toThrow();
  });

  it("applies bounded read defaults", () => {
    expect(parseBentoWebMcpReadInput("list_products", {})).toEqual({ limit: 30 });
    expect(parseBentoWebMcpReadInput("get_analytics_workspace", {})).toEqual({ range: "30d" });
  });

  it("accepts an optional owned publication when loading the legacy Store tool", () => {
    expect(
      parseBentoWebMcpReadInput("get_store_workspace", {
        publicationId: "11111111-1111-4111-8111-111111111111",
      }),
    ).toEqual({ publicationId: "11111111-1111-4111-8111-111111111111" });
  });
});

describe("WebMCP read result projection", () => {
  it("keeps useful Store fields while dropping customer and provider data", () => {
    const result = sanitizeBentoWebMcpReadResult("get_store_workspace", {
      publications: [
        { id: "pub-1", title: "Studio Notes", slug: "studio-notes", is_default: true },
        { id: "pub-2", title: "Product Notes", slug: "product-notes", is_default: false },
      ],
      selectedPublicationId: "pub-2",
      products: [{ id: "product", title: "Guide", private_url: "https://private.example" }],
      orders: [
        {
          id: "order",
          product_id: "product",
          status: "paid",
          gross_amount: 2500,
          net_amount: 2400,
          refunded_amount: 0,
          currency: "usd",
          paid_at: "2026-08-30T00:00:00Z",
          buyer_email: "buyer@example.com",
          provider_reference: "secret-provider-reference",
          metadata: { secret: true },
        },
      ],
      leads: [{ email: "lead@example.com" }],
      audienceContacts: [
        {
          id: "contact",
          name: "Audience member",
          marketing_status: "subscribed",
          source: "lead_form",
          email: "audience@example.com",
        },
      ],
      discountCodes: [
        {
          id: "discount",
          code: "SAVE10",
          discount_type: "percent",
          discount_value: 1000,
          max_redemptions: 50,
          max_redemptions_per_email: 1,
        },
      ],
    });

    expect(result).toMatchObject({
      publications: [
        { id: "pub-1", title: "Studio Notes" },
        { id: "pub-2", title: "Product Notes" },
      ],
      selectedPublicationId: "pub-2",
      orders: [
        {
          id: "order",
          gross_amount: 2500,
          net_amount: 2400,
          refunded_amount: 0,
        },
      ],
      loadedLeadCount: 1,
      loadedAudienceContactCount: 1,
      audienceContacts: [
        {
          id: "contact",
          name: "Audience member",
          marketing_status: "subscribed",
          source: "lead_form",
        },
      ],
      discountCodes: [
        {
          discount_value: 1000,
          max_redemptions: 50,
          max_redemptions_per_email: 1,
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(
      /buyer@example|lead@example|audience@example|secret-provider|metadata|private\.example/,
    );
  });

  it("drops booking emails, meeting URLs, review tokens, and connection emails", () => {
    const result = sanitizeBentoWebMcpReadResult("get_calendar_workspace", {
      calendarConnections: [
        { id: "calendar", provider: "google", status: "active", email: "owner@example.com" },
      ],
      fathomConnections: [{ id: "fathom", status: "active", email: "meeting@example.com" }],
      sessions: [{ id: "session", title: "Strategy call" }],
      bookings: [
        {
          id: "booking",
          product_id: "session",
          buyer_name: "Buyer",
          buyer_email: "buyer@example.com",
          meeting_url: "https://meet.example/secret",
          status: "confirmed",
        },
      ],
      reviews: [
        {
          id: "review",
          booking_id: "booking",
          reviewer_name: "Buyer",
          reviewer_email: "buyer@example.com",
          token_hash: "secret-token-hash",
          rating: 5,
        },
      ],
      publicPage: { enabled: true, name: "Calendar", username: "creator", internal: true },
    });

    expect(result).toMatchObject({
      bookings: [{ id: "booking", buyer_name: "Buyer", status: "confirmed" }],
      reviews: [{ id: "review", booking_id: "booking", rating: 5 }],
      publicPage: { enabled: true, name: "Calendar", username: "creator" },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /owner@example|meeting@example|buyer@example|meet\.example|secret-token|internal/,
    );
  });

  it("retains analytics context and record IDs for full detail reads, without provider payloads", () => {
    const result = sanitizeBentoWebMcpReadResult("get_analytics_workspace", {
      range: "30d",
      timeZone: "Asia/Kolkata",
      site: {
        totalViews: 10,
        totalClicks: 3,
        uniqueVisitors: 8,
        daily: [{ date: "2026-08-30", views: 10, clicks: 3, visitor_hash: "secret" }],
        hourly: Array.from({ length: 30 }, (_, index) => index),
      },
      socialSnapshots: [
        {
          connection_id: "internal-connection",
          provider: "instagram",
          provider_handle: "creator",
          followers: 100,
          views: 200,
          reach: 150,
          engagements: 20,
          fetched_at: "2026-08-30T00:00:00Z",
          metadata: { secret: true },
        },
      ],
      socialContent: [
        {
          id: "internal-row",
          connection_id: "internal-connection",
          remote_post_id: "provider-post-id",
          provider: "instagram",
          remote_post_url: "https://instagram.com/p/public",
          content_type: "video",
          views: 50,
          likes: 5,
          fetched_at: "2026-08-30T00:00:00Z",
        },
      ],
    });

    expect(result).toMatchObject({
      site: { totalViews: 10 },
      socialSnapshots: [{ provider: "instagram", followers: 100, reach: 150 }],
      socialContent: [
        {
          id: "internal-row",
          connection_id: "internal-connection",
          provider: "instagram",
          content_type: "video",
          views: 50,
          likes: 5,
        },
      ],
    });
    expect((result as { site: { hourly: unknown[] } }).site.hourly).toHaveLength(24);
    expect(JSON.stringify(result)).not.toMatch(/visitor_hash|provider-post-id|metadata/);
  });

  it("bounds Content Agent conversations and omits private media and provider payloads", () => {
    const messages = Array.from({ length: 35 }, (_, index) => ({
      id: `message-${index}`,
      role: "assistant",
      content: "A draft is ready.",
      created_at: "2026-10-14T00:00:00Z",
      payload: {
        action: "draft",
        message: "A draft is ready.",
        mediaAssets: [{ url: "https://private.example/media", providerToken: "secret" }],
        cards: [
          {
            type: "draft",
            cardId: "draft-1",
            platform: "instagram",
            format: "carousel",
            body: "Useful draft copy",
            slides: [{ heading: "Slide one", body: "A useful point", mediaId: "media-1" }],
            editorial: { angle: "A useful angle", sourceIds: ["private-source-id"] },
            sourceUrls: ["https://private.example/source"],
          },
        ],
      },
      provider_reference: "private-provider-reference",
    }));
    const result = sanitizeBentoWebMcpReadResult("get_content_agent", {
      thread: { id: "thread-1", title: "Draft ideas", private_note: "secret" },
      messages,
    }) as { messages: unknown[] };

    expect(result.messages).toHaveLength(30);
    expect(result.messages[0]).toMatchObject({ id: "message-5" });
    expect(result.messages[0]).toMatchObject({
      result: {
        cards: [
          {
            cardId: "draft-1",
            body: "Useful draft copy",
            slides: [{ heading: "Slide one", mediaId: "media-1" }],
          },
        ],
        mediaAssetCount: 1,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /private\.example|private-provider-reference|private-source-id|providerToken|private_note/,
    );
  });

  it("shows bounded Agent chat pin and unread state without internal thread data", () => {
    const result = sanitizeBentoWebMcpReadResult("get_content_agent", {
      threads: Array.from({ length: 60 }, (_, index) => ({
        id: `thread-${index}`,
        title: `Chat ${index}`,
        kind: "chat",
        pinned_at: index === 0 ? "2026-10-15T00:00:00Z" : null,
        unread_count: index,
        last_message_at: "2026-10-15T00:00:00Z",
        created_at: "2026-10-14T00:00:00Z",
        user_id: "private-owner-id",
      })),
    }) as { threads: unknown[] };
    expect(result.threads).toHaveLength(50);
    expect(result.threads[0]).toMatchObject({
      id: "thread-0",
      kind: "chat",
      pinned_at: "2026-10-15T00:00:00Z",
      unread_count: 0,
    });
    expect(JSON.stringify(result)).not.toContain("private-owner-id");
  });

  it("retains Brain and Discover provenance and Media URLs without credentials or raw provider errors", () => {
    const brain = sanitizeBentoWebMcpReadResult("get_content_brain", {
      profile: { goal: "reach_growth", nicheKeywords: ["design"], privateField: "secret" },
      items: [
        {
          id: "brain-1",
          title: "Voice",
          content: "Be clear",
          sourceUrl: "https://private.example",
        },
      ],
      sources: [
        {
          id: "source-1",
          provider: "google_calendar",
          displayName: "owner@example.com",
          status: "active",
        },
      ],
      indexing: { status: "ready", sourceCount: 3, error: "private-provider-error" },
    });
    const media = sanitizeBentoWebMcpReadResult("get_content_media", {
      photos: [
        {
          id: "photo-1",
          title: "Portrait",
          url: "https://private.example/image",
          sourceUrl: "https://private.example/post",
          tags: ["portrait"],
        },
      ],
      mediaPending: 1,
      limits: { manualItems: 50, bytes: 1000 },
    });
    const routines = sanitizeBentoWebMcpReadResult("get_content_routines", {
      routines: [{ id: "routine-1", template: "weekly", enabled: true, webhookSecret: "secret" }],
      activity: [{ id: "run-1", status: "failed", error_message: "private-provider-error" }],
    });
    const discover = sanitizeBentoWebMcpReadResult("get_content_discover", {
      discover: {
        status: "fresh",
        trends: [
          {
            id: "trend-1",
            title: "A trend",
            summary: "Worth reviewing",
            sourceUrl: "https://private.example/source",
            metadata: { secret: true },
          },
        ],
        creators: [
          { id: "creator-1", name: "Creator", profileUrl: "https://private.example/profile" },
        ],
      },
      preferences: { language: "en", region: "global", internalId: "secret" },
    });

    expect(brain).toMatchObject({
      items: [{ id: "brain-1", content: "Be clear", sourceUrl: "https://private.example" }],
      sources: [{ displayName: "owner@example.com" }],
    });
    expect(media).toMatchObject({ photos: [{ id: "photo-1", tags: ["portrait"] }] });
    expect(routines).toMatchObject({ activity: [{ id: "run-1", status: "failed" }] });
    expect(discover).toMatchObject({ discover: { trends: [{ id: "trend-1" }] } });
    expect(JSON.stringify({ brain, media, routines, discover })).not.toMatch(
      /private-provider-error|webhookSecret|internalId|metadata/,
    );
  });

  it("projects one self-hosted Discover recommendation with its source but without credentials", () => {
    const result = sanitizeBentoWebMcpReadResult("get_content_discover", {
      recommendation: {
        id: "recommendation-1",
        kind: "trend",
        title: "A useful trend",
        source_name: "Public source",
        source_published_at: "2026-10-15T00:00:00Z",
        metric_name: "views",
        metric_value: 100,
        source_url: "https://private.example/source",
        metadata: { providerToken: "secret" },
      },
    }) as { recommendation: Record<string, unknown> };
    expect(result.recommendation).toMatchObject({
      id: "recommendation-1",
      sourceName: "Public source",
      metricValue: 100,
      sourceUrl: "https://private.example/source",
    });
    expect(JSON.stringify(result)).not.toMatch(/providerToken|metadata/);
  });
});

describe("creator browser parity read/write wiring", () => {
  beforeEach(() => {
    Object.values(parity.operations).forEach((operation) => operation.mockReset());
    parity.from.mockReset();
  });
  const write = (
    operation: "manage_product" | "manage_page" | "manage_newsletter" | "manage_community",
    input: Record<string, unknown>,
  ) => runBentoWebMcpWrite({ data: { operation, input, confirmed: true } });
  it("forwards publication lifecycle and partial product patches with trusted ownership context", async () => {
    const publicationId = "11111111-1111-4111-8111-111111111111";
    await write("manage_newsletter", { action: "set_default", publicationId });
    expect(parity.operations.mutateNewsletter).toHaveBeenCalledWith(
      { userId: "authenticated-owner", supabase: expect.any(Object) },
      { action: "set_default", publicationId },
    );
    await write("manage_product", {
      action: "update",
      id: publicationId,
      product: { title: "Renamed" },
    });
    expect(parity.operations.mutateProduct).toHaveBeenCalledWith(expect.anything(), {
      action: "update",
      id: publicationId,
      product: { title: "Renamed" },
    });
    await write("manage_page", {
      action: "set_app_visibility",
      system: "community",
      visible: false,
    });
    expect(parity.operations.mutatePage).toHaveBeenCalledWith(expect.anything(), {
      action: "set_app_visibility",
      system: "community",
      visible: false,
    });
    expect(parity.middleware).toHaveBeenCalledWith([{ authenticated: true }]);
  });
  it("forwards a validated channel filter and projects safe channel, branding and like data", async () => {
    const productId = "11111111-1111-4111-8111-111111111111";
    const channelId = "22222222-2222-4222-8222-222222222222";
    parity.operations.getCommunityWorkspace.mockResolvedValue({
      selected: {
        id: productId,
        settings: { communityAvatarUrl: "/cdn/community.png", communityCoverUrl: "/cdn/cover.png" },
      },
      selectedChannelId: channelId,
      channels: [
        { id: channelId, name: "General", posting_mode: "members", creator_id: "private-owner" },
      ],
      posts: [
        {
          id: "post",
          channel_id: channelId,
          like_count: 3,
          member_avatar_upload_key: "never-output",
        },
      ],
      members: [
        {
          id: "grant",
          member_avatar_url: "/cdn/member.png",
          token_hash: "never-output",
          member_avatar_upload_key: "never-output",
        },
      ],
      stats: { members: 4, activeMembers: 3 },
    });
    const result = await runBentoWebMcpRead({
      data: { operation: "get_community_workspace", input: { productId, channelId } },
    });
    expect(parity.operations.getCommunityWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "authenticated-owner" }),
      productId,
      channelId,
    );
    expect(result).toMatchObject({
      selectedChannelId: channelId,
      channels: [{ id: channelId }],
      posts: [{ channel_id: channelId, like_count: 3 }],
      stats: { members: 4 },
    });
    expect(JSON.stringify(result)).not.toMatch(/never-output|private-owner/);
  });
  it("preserves editable product settings and marks oversized settings instead of silently truncating", () => {
    const result = sanitizeBentoWebMcpReadResult("get_store_workspace", {
      products: [
        {
          id: "product",
          settings: {
            lessons: [{ id: "lesson", title: "Intro" }],
            buyerQuestions: ["What do you need?"],
            api_key: "secret-key",
          },
        },
        { id: "big", settings: { lessons: [{ body: "x".repeat(300_000) }] } },
      ],
    }) as { products: Array<Record<string, unknown>> };
    expect(result.products[0].settings).toEqual({
      lessons: [{ id: "lesson", title: "Intro" }],
      buyerQuestions: ["What do you need?"],
    });
    expect(result.products[0].settingsComplete).toBe(false);
    expect(result.products[1].settings).toBeNull();
    expect(result.products[1].settingsComplete).toBe(false);
    expect(result.products[1].settingsReadError).toMatch(/get_product|limit/i);
  });
});

it("reads product detail only under the authenticated owner and scopes bounded course lessons", async () => {
  const productId = "11111111-1111-4111-8111-111111111111";
  const productQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: {
        id: productId,
        kind: "course",
        description: "x".repeat(5000),
        settings: {
          lessons: [{ id: "lesson", title: "Intro" }],
          provider_api_key: "never-output",
        },
      },
      error: null,
    }),
  };
  const lessonQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({
      data: [
        {
          id: "lesson",
          title: "Intro",
          content: { text: "Read this", auth_token: "never-output" },
        },
      ],
      error: null,
    }),
  };
  parity.from.mockImplementation((table) =>
    table === "commerce_products" ? productQuery : lessonQuery,
  );
  const result = await runBentoWebMcpRead({
    data: { operation: "get_product", input: { productId } },
  });
  expect(productQuery.eq).toHaveBeenCalledWith("creator_id", "authenticated-owner");
  expect(productQuery.eq).toHaveBeenCalledWith("id", productId);
  expect(lessonQuery.eq).toHaveBeenCalledWith("creator_id", "authenticated-owner");
  expect(lessonQuery.eq).toHaveBeenCalledWith("product_id", productId);
  expect(lessonQuery.limit).toHaveBeenCalledWith(201);
  expect(result).toMatchObject({
    product: { description: "x".repeat(5000), settingsComplete: false },
    lessons: [{ id: "lesson", content: { text: "Read this" } }],
    lessonsComplete: false,
  });
  expect(JSON.stringify(result)).not.toContain("never-output");
  productQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
  parity.from.mockClear();
  await expect(
    runBentoWebMcpRead({ data: { operation: "get_product", input: { productId } } }),
  ).rejects.toThrow("Product not found");
  expect(parity.from).toHaveBeenCalledTimes(1);
});

it("rejects invalid detail/channel identifiers and newsletter data before any underlying call", async () => {
  parity.operations.mutateNewsletter.mockClear();
  expect(() => parseBentoWebMcpReadInput("get_product", { productId: "other-owner" })).toThrow();
  expect(() =>
    parseBentoWebMcpReadInput("get_community_workspace", { channelId: "invalid" }),
  ).toThrow();
  await expect(
    runBentoWebMcpWrite({
      data: {
        operation: "manage_newsletter",
        input: { action: "set_default", publicationId: "invalid" },
        confirmed: true,
      },
    }),
  ).rejects.toThrow();
  expect(parity.operations.mutateNewsletter).not.toHaveBeenCalled();
});

it("preserves default currency in the creator profile and declares complete safe settings", () => {
  expect(
    sanitizeBentoWebMcpReadResult("get_profile_workspace", {
      profile: { commerce_default_currency: "eur", access_token: "secret" },
    }),
  ).toMatchObject({ profile: { commerce_default_currency: "eur" } });
  expect(
    sanitizeBentoWebMcpReadResult("get_product", {
      product: {
        id: "owned",
        settings: {
          buyerQuestions: ["Tell me more"],
          lessons: [{ id: "intro", title: "Introduction" }],
        },
      },
      lessons: [],
    }),
  ).toMatchObject({ product: { settingsComplete: true }, lessonsComplete: true });
});

it("preserves owned publication fields required to update an existing publication", () => {
  const publication = {
    id: "publication",
    title: "Notes",
    slug: "notes",
    description: "Weekly notes",
    sender_name: "Creator",
    reply_to_email: "creator@example.com",
    postal_address: "123 Main Street",
    logo_url: "/cdn/logo.png",
    accent_color: "#123456",
    default_template_id: "editorial",
    status: "published",
    is_default: true,
    paid_product_id: "paid-offer",
    updated_at: "2026-12-05T00:00:00Z",
  };
  const result = sanitizeBentoWebMcpReadResult("get_store_workspace", {
    publications: [{ ...publication, provider_token: "never-output", creator_id: "private-owner" }],
  });
  expect(result).toMatchObject({ publications: [publication] });
  expect(JSON.stringify(result)).not.toMatch(/never-output|private-owner/);
});

/* eslint-disable @typescript-eslint/no-explicit-any -- Exercise real member authorization helpers against a deterministic query boundary. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  calls: [] as Array<{ table: string; operation: string; select: string; filters: any[] }>,
  cookie: undefined as string | undefined,
  maxAuthorIds: Infinity,
  rpc: vi.fn(),
  likeSummaries: [] as any[],
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: any) => fn,
  createServerFn: () => {
    let validate = (value: any) => value;
    const builder: any = {
      middleware: () => builder,
      validator: (fn: any) => {
        validate = fn;
        return builder;
      },
      handler: (fn: any) => (input: any) => fn({ data: validate(input.data) }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ getCookie: () => fixture.cookie }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
vi.mock("./billing-public.server", () => ({ isWorkspacePublicBillingAvailable: async () => true }));
vi.mock("./plan.server", () => ({ getPlan: async () => "store", requirePlanEntitlement: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from, rpc: fixture.rpc },
}));

function from(table: string) {
  const filters: any[] = [];
  let selected = "*";
  let operation = "read";
  let patch: any;
  let maximum = Infinity;
  const finish = async (single = false) => {
    fixture.calls.push({ table, operation, select: selected, filters: [...filters] });
    if (
      table === "commerce_access_grants" &&
      filters.some(
        ([op, key, value]) => op === "in" && key === "id" && value.length > fixture.maxAuthorIds,
      )
    ) {
      return {
        data: null,
        error: { message: "414 URI Too Long: author query exceeds the gateway limit" },
      };
    }
    let rows = (fixture.tables[table] ?? [])
      .filter((row) =>
        filters.every(([op, key, value]) =>
          op === "in"
            ? value.includes(row[key])
            : op === "gt"
              ? row[key] > value
              : (row[key] ?? null) === value,
        ),
      )
      .slice(0, maximum);
    if (operation === "update") rows.forEach((row) => Object.assign(row, patch));
    if (operation === "insert") {
      rows = [{ id: postId, created_at: "2026-12-01", ...patch }];
      (fixture.tables[table] ??= []).push(...rows);
    }
    rows = rows.map((row) =>
      selected === "*"
        ? { ...row }
        : Object.fromEntries(
            selected
              .split(",")
              .map((field) => field.trim())
              .map((field) => [field, row[field]]),
          ),
    );
    return { data: single ? (rows[0] ?? null) : rows, error: null };
  };
  const query: any = {
    select: (value = "*") => {
      selected = value;
      return query;
    },
    eq: (key: string, value: any) => {
      filters.push(["eq", key, value]);
      return query;
    },
    is: (key: string, value: any) => {
      filters.push(["eq", key, value]);
      return query;
    },
    in: (key: string, value: any) => {
      filters.push(["in", key, value]);
      return query;
    },
    gt: (key: string, value: any) => {
      filters.push(["gt", key, value]);
      return query;
    },
    order: () => query,
    limit: (value: number) => {
      maximum = value;
      return query;
    },
    update: (value: any) => {
      patch = value;
      operation = "update";
      return query;
    },
    insert: (value: any) => {
      patch = value;
      operation = "insert";
      return query;
    },
    single: () => finish(true),
    maybeSingle: () => finish(true),
    then: (resolve: any, reject: any) => finish().then(resolve, reject),
  };
  return query;
}

import { commerceTokenHash } from "./commerce-access.server";
import { safeMediaUrl } from "./safe-url";
import {
  getCommerceAccess,
  createCommerceCommunityPost,
  createCommerceCommunityComment,
  moderateCommerceCommunityContent,
  saveCommerceCommunityPreferences,
  markCommerceCommunityNotificationsRead,
  setCommerceCommunityPostLike,
} from "./commerce.functions";

const token = "access_" + "a".repeat(30);
const session = "session_" + "b".repeat(30);
const creatorId = "11111111-1111-4111-8111-111111111111";
const productId = "22222222-2222-4222-8222-222222222222";
const grantId = "33333333-3333-4333-8333-333333333333";
const channelId = "44444444-4444-4444-8444-444444444444";
const otherChannelId = "55555555-5555-4555-8555-555555555555";
const postId = "66666666-6666-4666-8666-666666666666";
const hiddenPostId = "77777777-7777-4777-8777-777777777777";
const commentId = "88888888-8888-4888-8888-888888888888";
const call = (fn: any, data: any = {}) => fn({ data: { token, ...data } });
async function verify() {
  fixture.cookie = session;
  fixture.tables.commerce_community_member_sessions = [
    {
      id: "session",
      token_hash: await commerceTokenHash(session),
      grant_id: grantId,
      email_normalized: "member@example.com",
      revoked_at: null,
      expires_at: "2099-01-01",
    },
  ];
}
beforeEach(async () => {
  fixture.cookie = undefined;
  fixture.maxAuthorIds = Infinity;
  fixture.calls = [];
  fixture.likeSummaries = [];
  // The SQL lifecycle and R2 cleanup have separate production tests; this is
  // the RPC boundary, so these cases verify parameter and response wiring.
  fixture.rpc.mockReset().mockImplementation(async (name: string, params: any) => {
    if (name === "get_commerce_community_like_summaries")
      return { data: fixture.likeSummaries, error: null };
    if (name !== "save_commerce_community_preferences") throw new Error("Unexpected RPC");
    const grant = fixture.tables.commerce_access_grants.find((row) => row.id === params.p_grant_id);
    if (
      params.p_update_avatar &&
      typeof params.p_avatar_url === "string" &&
      params.p_avatar_url !== grant.member_avatar_url &&
      params.p_avatar_url !== grant.member_avatar_upload_url
    ) {
      return { data: { saved: false, avatarDenied: true, cleanupKeys: [] }, error: null };
    }
    Object.assign(grant, {
      member_name: params.p_display_name,
      community_notifications_enabled: params.p_notifications_enabled,
    });
    if (params.p_update_avatar) grant.member_avatar_url = params.p_avatar_url;
    return {
      data: {
        saved: true,
        member_name: grant.member_name,
        member_avatar_url: grant.member_avatar_url,
        community_notifications_enabled: grant.community_notifications_enabled,
        cleanupKeys: [],
      },
      error: null,
    };
  });
  fixture.tables = {
    commerce_access_grants: [
      {
        id: grantId,
        product_id: productId,
        creator_id: creatorId,
        buyer_email: "member@example.com",
        status: "active",
        expires_at: null,
        token_hash: await commerceTokenHash(token),
        community_role: "moderator",
        member_name: "Current name",
        member_avatar_url: "https://example.com/current.png",
        member_avatar_upload_url: "https://example.com/pending.png",
        member_avatar_upload_key: "private/pending",
        delivery_snapshot: { secret: true },
      },
    ],
    commerce_products: [
      {
        id: productId,
        creator_id: creatorId,
        kind: "paid_community",
        settings: { welcomeMessage: "Secret" },
      },
    ],
    profiles: [
      { id: creatorId, username: "creator", avatar_url: "https://example.com/creator.png" },
    ],
    commerce_community_channels: [
      {
        id: channelId,
        product_id: productId,
        creator_id: creatorId,
        name: "General",
        position: 0,
        posting_mode: "members",
        archived_at: null,
      },
    ],
    commerce_community_posts: [
      {
        id: postId,
        channel_id: channelId,
        product_id: productId,
        creator_id: creatorId,
        access_grant_id: grantId,
        author_kind: "member",
        author_name: "Old name",
        body: "Visible",
        moderation_status: "published",
      },
      {
        id: hiddenPostId,
        channel_id: channelId,
        product_id: productId,
        creator_id: creatorId,
        moderation_status: "hidden",
        body: "Hidden",
      },
    ],
    commerce_community_comments: [
      {
        id: commentId,
        post_id: hiddenPostId,
        product_id: productId,
        creator_id: creatorId,
        author_kind: "member",
        body: "Hidden parent comment",
        moderation_status: "published",
      },
    ],
    commerce_community_notifications: [
      {
        id: "hidden-notification",
        product_id: productId,
        creator_id: creatorId,
        access_grant_id: grantId,
        post_id: hiddenPostId,
        kind: "comment",
        title: "Hidden",
        body: "Hidden parent preview",
      },
    ],
  };
});

describe("verified community member API integration", () => {
  it("returns only the verification gate before querying any private content", async () => {
    expect(await call(getCommerceAccess)).toEqual({ requiresCommunityVerification: true });
    expect(fixture.calls.map((entry) => entry.table)).toEqual([
      "commerce_access_grants",
      "commerce_products",
    ]);
    expect(fixture.rpc).not.toHaveBeenCalled();
  });
  it.each([
    [createCommerceCommunityPost, { body: "Hello" }],
    [createCommerceCommunityComment, { postId, body: "Hello" }],
    [moderateCommerceCommunityContent, { contentId: postId, kind: "post", status: "hidden" }],
    [saveCommerceCommunityPreferences, { displayName: "Name", notificationsEnabled: true }],
    [markCommerceCommunityNotificationsRead, { notificationIds: [commentId] }],
    [setCommerceCommunityPostLike, { postId, liked: true }],
  ])("rejects a direct unverified write", async (fn, data) => {
    await expect(call(fn, data)).rejects.toThrow(/active|verif/i);
    expect(fixture.calls.every((entry) => entry.operation === "read")).toBe(true);
  });
  it("returns current scoped author identity and excludes hidden-parent comments and notifications", async () => {
    await verify();
    fixture.tables.commerce_community_notifications.push(
      {
        id: "visible",
        product_id: productId,
        creator_id: creatorId,
        access_grant_id: grantId,
        post_id: postId,
        kind: "comment",
        body: "Visible preview",
      },
      {
        id: "hidden-comment",
        product_id: productId,
        creator_id: creatorId,
        access_grant_id: grantId,
        post_id: postId,
        comment_id: commentId,
        kind: "comment",
        body: "Hidden comment preview",
      },
      {
        id: "generic-moderation",
        product_id: productId,
        creator_id: creatorId,
        access_grant_id: grantId,
        kind: "moderation",
        title: "Potential private title",
        body: "Potential hidden preview",
      },
    );
    const result = await call(getCommerceAccess);
    expect(result.selectedCommunityChannelId).toBe(channelId);
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0]).toMatchObject({
      author_name: "Current name",
      author_avatar_url: "https://example.com/current.png",
    });
    expect(result.posts[0]).not.toHaveProperty("access_grant_id");
    expect(result.comments).toEqual([]);
    expect(result.communityNotifications.map((entry: any) => entry.id)).toEqual([
      "visible",
      "generic-moderation",
    ]);
    expect(result.communityNotifications[1]).toMatchObject({
      title: "Community moderation update",
      body: "",
    });
    expect(result.grant).not.toHaveProperty("token_hash");
    expect(result.grant).not.toHaveProperty("member_avatar_upload_key");
    expect(result.grant).not.toHaveProperty("delivery_snapshot");
    const authorRead = fixture.calls.find(
      (entry) =>
        entry.table === "commerce_access_grants" &&
        entry.filters.some(([operation]) => operation === "in"),
    );
    expect(authorRead?.select).toBe("id, member_name, member_avatar_url");
    expect(authorRead?.filters).toContainEqual(["eq", "creator_id", creatorId]);
    expect(authorRead?.filters).toContainEqual(["eq", "product_id", productId]);
  });
  it.each(["foreign", "archived"])("rejects an explicit %s channel", async (mode) => {
    await verify();
    if (mode === "archived")
      fixture.tables.commerce_community_channels.push({
        id: otherChannelId,
        product_id: productId,
        creator_id: creatorId,
        archived_at: "2026-12-01",
      });
    await expect(call(getCommerceAccess, { channelId: otherChannelId })).rejects.toThrow(
      /channel/i,
    );
    await expect(
      call(createCommerceCommunityPost, { channelId: otherChannelId, body: "Hello" }),
    ).rejects.toThrow(/channel/i);
  });
  it("rejects arbitrary avatars and saves only the registered upload without changing purchase email", async () => {
    await verify();
    await expect(
      call(saveCommerceCommunityPreferences, {
        displayName: "New",
        notificationsEnabled: false,
        avatarUrl: "https://evil.example/avatar.png",
      }),
    ).rejects.toThrow(/avatar|upload/i);
    const result = await call(saveCommerceCommunityPreferences, {
      displayName: "New",
      notificationsEnabled: false,
      avatarUrl: "https://example.com/pending.png",
    });
    expect(result.member_avatar_url).toBe("https://example.com/pending.png");
    expect(fixture.tables.commerce_access_grants[0].buyer_email).toBe("member@example.com");
  });
  it("preserves non-community access without a community session", async () => {
    fixture.tables.commerce_products[0].kind = "course";
    expect((await call(getCommerceAccess)).product.kind).toBe("course");
  });
  it("enriches only the visible channel's posts with aggregate likes without serializing actors", async () => {
    await verify();
    fixture.likeSummaries = [
      {
        post_id: postId,
        like_count: "2007",
        liked_by_member: true,
        actor_email: "secret@example.com",
        actor_grant_ids: [grantId],
      },
      { post_id: hiddenPostId, like_count: 7000, liked_by_member: true },
    ];
    const result = await call(getCommerceAccess, { channelId });
    expect(result.posts[0]).toMatchObject({ like_count: 2007, liked_by_member: true });
    expect(result.posts[0]).not.toHaveProperty("actor_email");
    expect(result.posts[0]).not.toHaveProperty("actor_grant_ids");
    expect(fixture.rpc).toHaveBeenCalledWith("get_commerce_community_like_summaries", {
      p_product_id: productId,
      p_creator_id: creatorId,
      p_post_ids: [postId],
      p_member_grant_id: grantId,
    });
    expect(fixture.calls.some((entry) => entry.table === "commerce_community_post_likes")).toBe(
      false,
    );
  });
  it("sets the desired like state with a fresh scoped session proof and returns only aggregate fields", async () => {
    await verify();
    fixture.rpc.mockResolvedValue({
      data: {
        post_id: postId,
        like_count: 2007,
        liked_by_member: true,
        buyer_email: "secret@example.com",
        actors: [grantId],
      },
      error: null,
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await call(setCommerceCommunityPostLike, { postId, liked: true })).toEqual({
        post_id: postId,
        like_count: 2007,
        liked_by_member: true,
      });
    }
    expect(fixture.rpc).toHaveBeenNthCalledWith(1, "set_commerce_community_post_like", {
      p_grant_id: grantId,
      p_email: "member@example.com",
      p_session_token_hash: await commerceTokenHash(session),
      p_post_id: postId,
      p_liked: true,
    });
    expect(fixture.rpc.mock.calls[1][1].p_liked).toBe(true);
    expect(fixture.calls.every((entry) => entry.operation === "read")).toBe(true);
    expect(fixture.calls.some((entry) => entry.table === "commerce_community_notifications")).toBe(
      false,
    );
  });
  it("allows liking creator announcements and explicitly clearing the desired like state", async () => {
    await verify();
    fixture.tables.commerce_community_channels[0].posting_mode = "creator";
    fixture.tables.commerce_community_posts[0].author_kind = "creator";
    fixture.rpc.mockResolvedValueOnce({
      data: { post_id: postId, like_count: 1, liked_by_member: true },
      error: null,
    });
    expect(await call(setCommerceCommunityPostLike, { postId, liked: true })).toEqual({
      post_id: postId,
      like_count: 1,
      liked_by_member: true,
    });
    fixture.rpc.mockResolvedValueOnce({
      data: { post_id: postId, like_count: 0, liked_by_member: false },
      error: null,
    });
    expect(await call(setCommerceCommunityPostLike, { postId, liked: false })).toEqual({
      post_id: postId,
      like_count: 0,
      liked_by_member: false,
    });
    expect(fixture.rpc.mock.calls[1][1].p_liked).toBe(false);
  });
  it.each(["foreign", "hidden", "archived"])(
    "honors the transaction's %s post denial for likes",
    async () => {
      await verify();
      fixture.rpc.mockResolvedValueOnce({
        data: null,
        error: { code: "42501", message: "This community update is not available." },
      });
      await expect(call(setCommerceCommunityPostLike, { postId, liked: false })).rejects.toThrow(
        /not available/i,
      );
      expect(fixture.calls.every((entry) => entry.operation === "read")).toBe(true);
    },
  );
  it("scopes posts before the 100-row limit and comments to the selected channel", async () => {
    await verify();
    fixture.tables.commerce_community_posts.unshift(
      ...Array.from({ length: 101 }, (_, index) => ({
        id: `other-${index}`,
        channel_id: otherChannelId,
        product_id: productId,
        creator_id: creatorId,
        moderation_status: "published",
      })),
    );
    const result = await call(getCommerceAccess, { channelId });
    expect(result.posts.map((post: any) => post.id)).toEqual([postId]);
    const postsRead = fixture.calls.find((entry) => entry.table === "commerce_community_posts");
    expect(postsRead?.filters).toContainEqual(["eq", "channel_id", channelId]);
  });
  it("enriches all 1,100 distinct authors within gateway limits using scoped batches", async () => {
    await verify();
    fixture.maxAuthorIds = 100;
    const authors = Array.from({ length: 1_100 }, (_, index) => ({
      id: `90000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
      product_id: productId,
      creator_id: creatorId,
      member_name: `Current author ${index}`,
      member_avatar_url: `https://example.com/avatars/${index}.png`,
      buyer_email: `private-${index}@example.com`,
    }));
    fixture.tables.commerce_access_grants.push(...authors);
    const content = (author: any, index: number) => ({
      id: `content-${index}`,
      product_id: productId,
      creator_id: creatorId,
      channel_id: channelId,
      access_grant_id: author.id,
      author_kind: "member",
      author_name: "Stale name",
      moderation_status: "published",
    });
    fixture.tables.commerce_community_posts = authors.slice(0, 100).map(content);
    fixture.tables.commerce_community_comments = authors.slice(100).map((author, index) => ({
      ...content(author, index + 100),
      post_id: fixture.tables.commerce_community_posts[0].id,
    }));
    const result = await call(getCommerceAccess, { channelId });
    expect([...result.posts, ...result.comments]).toEqual(
      authors.map((author, index) =>
        expect.objectContaining({
          id: `content-${index}`,
          author_name: author.member_name,
          author_avatar_url: author.member_avatar_url,
        }),
      ),
    );
    const authorReads = fixture.calls.filter(
      (entry) =>
        entry.table === "commerce_access_grants" && entry.filters.some(([op]) => op === "in"),
    );
    expect(authorReads).toHaveLength(11);
    const requestedIds = authorReads.flatMap((entry) => {
      expect(entry.select).toBe("id, member_name, member_avatar_url");
      expect(entry.filters).toContainEqual(["eq", "product_id", productId]);
      expect(entry.filters).toContainEqual(["eq", "creator_id", creatorId]);
      const ids = entry.filters.find(([op, key]) => op === "in" && key === "id")[2];
      expect(ids.length).toBeLessThanOrEqual(100);
      return ids;
    });
    expect(new Set(requestedIds).size).toBe(1_100);
    expect(
      [...result.posts, ...result.comments].every(
        (row: any) => !("access_grant_id" in row) && !("buyer_email" in row),
      ),
    ).toBe(true);
  });
  it("returns no feed or notifications when every channel is archived", async () => {
    await verify();
    fixture.tables.commerce_community_channels[0].archived_at = "2026-12-01";
    const result = await call(getCommerceAccess);
    expect(result).toMatchObject({
      communityChannels: [],
      selectedCommunityChannelId: null,
      posts: [],
      comments: [],
      communityNotifications: [],
    });
    expect(
      fixture.calls.some((entry) =>
        [
          "commerce_community_posts",
          "commerce_community_comments",
          "commerce_community_notifications",
        ].includes(entry.table),
      ),
    ).toBe(false);
  });
  it("permits announcement comments while denying announcement posts and the product-wide posting restriction", async () => {
    await verify();
    fixture.tables.commerce_community_channels[0].posting_mode = "creator";
    await expect(call(createCommerceCommunityPost, { channelId, body: "Hello" })).rejects.toThrow(
      /creator/i,
    );
    expect(await call(createCommerceCommunityComment, { postId, body: "A comment" })).toMatchObject(
      { channel_id: channelId, author_avatar_url: "https://example.com/current.png" },
    );
    fixture.tables.commerce_community_channels[0].posting_mode = "members";
    fixture.tables.commerce_products[0].settings.allowMemberPosts = false;
    await expect(call(createCommerceCommunityPost, { channelId, body: "Hello" })).rejects.toThrow(
      /creator/i,
    );
  });
  it.each(["archived", "foreign", "hidden"])(
    "rejects comments on %s parents and moderation through those parents",
    async (mode) => {
      await verify();
      fixture.tables.commerce_community_comments[0].post_id = postId;
      if (mode === "archived")
        fixture.tables.commerce_community_channels[0].archived_at = "2026-12-01";
      if (mode === "foreign")
        fixture.tables.commerce_community_posts[0].channel_id = otherChannelId;
      if (mode === "hidden")
        fixture.tables.commerce_community_posts[0].moderation_status = "hidden";
      await expect(call(createCommerceCommunityComment, { postId, body: "Hello" })).rejects.toThrow(
        /channel|post/i,
      );
      await expect(
        call(moderateCommerceCommunityContent, {
          contentId: commentId,
          kind: "comment",
          status: "hidden",
        }),
      ).rejects.toThrow(/channel|post/i);
      expect(fixture.calls.every((entry) => entry.operation === "read")).toBe(true);
    },
  );
  it.each(["digital_product", "course", "booking", "webinar", "bundle"])(
    "preserves %s delivery and rejects it as a member-write identity",
    async (kind) => {
      await verify();
      fixture.tables.commerce_products[0].kind = kind;
      const result = await call(getCommerceAccess);
      expect(result.product.kind).toBe(kind);
      expect(result.grant.id).toBe(grantId);
      await expect(
        call(saveCommerceCommunityPreferences, {
          displayName: "Name",
          notificationsEnabled: false,
        }),
      ).rejects.toThrow(/active/i);
    },
  );
  it("keeps digital delivery snapshots, course lessons, bookings and bundle contents available", async () => {
    const grant = fixture.tables.commerce_access_grants[0];
    const product = fixture.tables.commerce_products[0];
    const file = { key: "private/delivery.pdf", name: "Original download" };
    grant.delivery_snapshot = { files: [file] };
    product.kind = "digital_product";
    expect((await call(getCommerceAccess)).product.settings.files).toEqual([file]);
    product.kind = "course";
    fixture.tables.commerce_course_lessons = [
      {
        id: commentId,
        product_id: productId,
        position: 0,
        title: "Private lesson",
        content: { body: "Course body" },
      },
    ];
    expect((await call(getCommerceAccess)).lessons[0]).toMatchObject({
      title: "Private lesson",
      body: "Course body",
    });
    product.kind = "booking";
    grant.order_id = "order";
    fixture.tables.commerce_bookings = [
      { id: "booking", order_id: "order", starts_at: "2099-01-01" },
    ];
    expect((await call(getCommerceAccess)).bookings).toHaveLength(1);
    product.kind = "bundle";
    grant.delivery_snapshot = {
      bundleProductIds: [otherChannelId],
      bundleFiles: [{ productId: otherChannelId, file }],
    };
    fixture.tables.commerce_products.push({
      id: otherChannelId,
      creator_id: creatorId,
      kind: "digital_product",
      settings: {},
    });
    expect((await call(getCommerceAccess)).bundleProducts[0].product.settings.files).toEqual([
      file,
    ]);
  });
  it("preserves an omitted avatar and clears only the current image on explicit null", async () => {
    await verify();
    const input = { displayName: "Name", notificationsEnabled: false };
    expect((await call(saveCommerceCommunityPreferences, input)).member_avatar_url).toBe(
      "https://example.com/current.png",
    );
    expect(
      (await call(saveCommerceCommunityPreferences, { ...input, avatarUrl: null }))
        .member_avatar_url,
    ).toBeNull();
  });
  it("commits profile preferences through the session-bound avatar lifecycle RPC without exposing cleanup keys", async () => {
    await verify();
    fixture.rpc.mockResolvedValueOnce({
      data: {
        saved: true,
        member_name: "Saved atomically",
        member_avatar_url: "https://example.com/pending.png",
        community_notifications_enabled: false,
        cleanupKeys: ["users/foreign/image/private.png"],
      },
      error: null,
    });
    const result = await call(saveCommerceCommunityPreferences, {
      displayName: "New",
      notificationsEnabled: false,
      avatarUrl: "https://example.com/pending.png",
    });
    expect(fixture.rpc).toHaveBeenCalledWith("save_commerce_community_preferences", {
      p_grant_id: grantId,
      p_email: "member@example.com",
      p_session_token_hash: await commerceTokenHash(session),
      p_display_name: "New",
      p_notifications_enabled: false,
      p_avatar_url: "https://example.com/pending.png",
      p_update_avatar: true,
    });
    expect(result).toEqual({
      id: grantId,
      member_name: "Saved atomically",
      member_avatar_url: "https://example.com/pending.png",
      community_notifications_enabled: false,
    });
    expect(fixture.calls.some((entry) => entry.operation !== "read")).toBe(false);
  });
  it("honors an atomic avatar denial if the pending image changed after authorization", async () => {
    await verify();
    fixture.rpc.mockResolvedValueOnce({
      data: { saved: false, avatarDenied: true, cleanupKeys: [] },
      error: null,
    });
    await expect(
      call(saveCommerceCommunityPreferences, {
        displayName: "New",
        notificationsEnabled: true,
        avatarUrl: "https://example.com/pending.png",
      }),
    ).rejects.toThrow(/upload|avatar/i);
    expect(fixture.tables.commerce_access_grants[0].member_name).toBe("Current name");
    expect(fixture.calls.some((entry) => entry.operation !== "read")).toBe(false);
  });
  it("fails closed when the save transaction finds that the verified session was revoked", async () => {
    await verify();
    fixture.rpc.mockResolvedValueOnce({ data: { saved: false, cleanupKeys: [] }, error: null });
    await expect(
      call(saveCommerceCommunityPreferences, { displayName: "Name", notificationsEnabled: true }),
    ).rejects.toThrow(/active/i);
    expect(fixture.tables.commerce_access_grants[0].member_name).toBe("Current name");
    expect(fixture.calls.some((entry) => entry.operation !== "read")).toBe(false);
  });
  it("saves and renders the registered same-origin CDN avatar while rejecting unregistered relative paths", async () => {
    await verify();
    const avatarUrl = `/cdn/users/${creatorId}/image/avatar.png`;
    fixture.tables.commerce_access_grants[0].member_avatar_upload_url = avatarUrl;
    await expect(
      call(saveCommerceCommunityPreferences, {
        displayName: "Name",
        notificationsEnabled: true,
        avatarUrl: "/cdn/users/other/image/unregistered.png",
      }),
    ).rejects.toThrow(/upload|avatar/i);
    await call(saveCommerceCommunityPreferences, {
      displayName: "Name",
      notificationsEnabled: true,
      avatarUrl,
    });
    const result = await call(getCommerceAccess);
    expect(result.grant.member_avatar_url).toBe(avatarUrl);
    expect(safeMediaUrl(result.posts[0].author_avatar_url)).toBe(avatarUrl);
  });
  it.each([
    "//other.example/avatar.png",
    "/cdn/../avatar.png",
    "/cdn/%2e%2e/avatar.png",
    "javascript:alert(1)",
    "data:image/png;base64,a",
    "file:///avatar.png",
  ])("rejects an unsafe avatar URL before the save RPC: %s", async (avatarUrl) => {
    await verify();
    fixture.tables.commerce_access_grants[0].member_avatar_upload_url = avatarUrl;
    await expect(async () =>
      call(saveCommerceCommunityPreferences, {
        displayName: "Name",
        notificationsEnabled: true,
        avatarUrl,
      }),
    ).rejects.toThrow();
    expect(fixture.rpc).not.toHaveBeenCalled();
  });
  it.each([
    "revoked grant",
    "expired grant",
    "revoked session",
    "expired session",
    "wrong session email",
  ])("rechecks %s for access and every direct member write", async (mode) => {
    await verify();
    if (mode === "revoked grant") fixture.tables.commerce_access_grants[0].status = "revoked";
    if (mode === "expired grant")
      fixture.tables.commerce_access_grants[0].expires_at = "2000-01-01";
    if (mode === "revoked session")
      fixture.tables.commerce_community_member_sessions[0].revoked_at = "2026-12-01";
    if (mode === "expired session")
      fixture.tables.commerce_community_member_sessions[0].expires_at = "2000-01-01";
    if (mode === "wrong session email")
      fixture.tables.commerce_community_member_sessions[0].email_normalized = "other@example.com";
    const result = await call(getCommerceAccess);
    expect(result === null || result.requiresCommunityVerification === true).toBe(true);
    const writes = [
      [createCommerceCommunityPost, { body: "Hello" }],
      [createCommerceCommunityComment, { postId, body: "Hello" }],
      [moderateCommerceCommunityContent, { contentId: postId, kind: "post", status: "hidden" }],
      [saveCommerceCommunityPreferences, { displayName: "Name", notificationsEnabled: true }],
      [markCommerceCommunityNotificationsRead, { notificationIds: [commentId] }],
      [setCommerceCommunityPostLike, { postId, liked: true }],
    ];
    for (const [fn, data] of writes) await expect(call(fn, data)).rejects.toThrow(/active|verif/i);
    expect(fixture.calls.every((entry) => entry.operation === "read")).toBe(true);
  });
});

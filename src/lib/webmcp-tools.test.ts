import { z } from "zod";
import { mcpProductMutationSchema } from "./mcp-product-contract";
import { communityMutationInputSchema } from "./mcp-community-contract";
import { newsletterMutationInputSchema } from "./mcp-newsletter-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthenticatedWebMcpTools } from "./webmcp-tools";

const { runRead, runWrite } = vi.hoisted(() => ({ runRead: vi.fn(), runWrite: vi.fn() }));

vi.mock("./webmcp.functions", () => ({
  runBentoWebMcpRead: runRead,
  runBentoWebMcpWrite: runWrite,
}));

describe("authenticated WebMCP tools", () => {
  beforeEach(() => {
    runRead.mockReset();
    runWrite.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes every authenticated operation with unique names", () => {
    const tools = createAuthenticatedWebMcpTools(vi.fn());
    expect(tools).toHaveLength(45);
    expect(new Set(tools.map((tool) => tool.name)).size).toBe(tools.length);
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "get_bento_overview",
        "manage_block",
        "manage_product",
        "create_social_post",
        "list_uploaded_media",
        "manage_calendar",
        "manage_community",
        "update_profile",
        "manage_content_brain",
        "manage_content_media",
        "manage_content_routine",
        "manage_content_agent",
        "manage_content_discover",
      ]),
    );
  });

  it("keeps legacy tool IDs while exposing publication-aware Email Marketing inputs", () => {
    const tools = Object.fromEntries(
      createAuthenticatedWebMcpTools(vi.fn()).map((tool) => [tool.name, tool]),
    );
    const storeSchema = tools.get_store_workspace.inputSchema as {
      properties: Record<string, Record<string, unknown>>;
    };
    const audienceSchema = tools.manage_audience.inputSchema as {
      oneOf: Array<{
        properties: Record<string, Record<string, unknown>>;
        required: string[];
      }>;
    };
    const audienceVariant = (action: string) =>
      audienceSchema.oneOf.find((variant) => variant.properties.action.const === action)!;

    expect(tools).toHaveProperty("get_store_workspace");
    expect(tools).toHaveProperty("manage_audience");
    expect(storeSchema.properties.publicationId).toMatchObject({ format: "uuid" });
    expect(audienceVariant("create_list").required).toContain("publicationId");
    expect(audienceVariant("save_campaign").required).toContain("publicationId");
    expect(audienceVariant("delete_list").properties.publicationId).toMatchObject({
      format: "uuid",
    });
    expect(tools.get_store_workspace.description).toContain("Posts");
    expect(tools.manage_audience.description).not.toMatch(/issue/i);
  });

  it("names the selected publication in audience write confirmation", async () => {
    const publicationId = "11111111-1111-4111-8111-111111111111";
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const tool = createAuthenticatedWebMcpTools(vi.fn()).find(
      (candidate) => candidate.name === "manage_audience",
    );

    await expect(
      tool?.execute(
        { action: "create_list", publicationId, name: "Readers" },
        { signal: new AbortController().signal },
      ),
    ).rejects.toThrow("did not approve");
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining(`"publicationId": "${publicationId}"`),
    );
  });

  it("does not run a denied write", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const refresh = vi.fn();
    const tool = createAuthenticatedWebMcpTools(refresh).find(
      (candidate) => candidate.name === "manage_page",
    );
    const signal = new AbortController().signal;

    await expect(tool?.execute({ action: "create", name: "Press" }, { signal })).rejects.toThrow(
      "did not approve",
    );
    expect(confirm).toHaveBeenCalledOnce();
    expect(runWrite).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("directs oversized browser media to binary upload before approval or a network request", async () => {
    const confirm = vi.spyOn(window, "confirm");
    const refresh = vi.fn();
    const tool = createAuthenticatedWebMcpTools(refresh).find(
      (candidate) => candidate.name === "upload_media",
    )!;

    await expect(
      tool.execute(
        {
          base64: btoa("x".repeat(128 * 1024 + 1)),
          fileName: "video.mp4",
          mimeType: "video/mp4",
          kind: "video",
        },
        { signal: new AbortController().signal },
      ),
    ).rejects.toThrow("begin_media_upload");
    expect(confirm).not.toHaveBeenCalled();
    expect(runWrite).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(tool.description).toContain("128 KiB");
  });

  it("keeps a maximum-size browser inline upload below the server request limit", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    runWrite.mockResolvedValue({ key: "media/photo.png" });
    const tool = createAuthenticatedWebMcpTools(vi.fn()).find(
      (candidate) => candidate.name === "upload_media",
    )!;
    await tool.execute(
      {
        base64: btoa("x".repeat(128 * 1024)),
        fileName: "photo.png",
        mimeType: "image/png",
        kind: "image",
      },
      { signal: new AbortController().signal },
    );
    expect(runWrite).toHaveBeenCalledOnce();
    expect(new TextEncoder().encode(JSON.stringify(runWrite.mock.calls[0][0])).length).toBeLessThan(
      256 * 1024,
    );
  });

  it("runs an approved write exactly once", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    runWrite.mockResolvedValue({ id: "page-id" });
    const refresh = vi.fn().mockResolvedValue(undefined);
    const tool = createAuthenticatedWebMcpTools(refresh).find(
      (candidate) => candidate.name === "manage_page",
    );
    const input = { action: "create", name: "Press" };

    await expect(
      tool?.execute(input, { signal: new AbortController().signal }),
    ).resolves.toMatchObject({ structuredContent: { result: { id: "page-id" } } });
    expect(confirm).toHaveBeenCalledOnce();
    expect(runWrite).toHaveBeenCalledOnce();
    expect(runWrite).toHaveBeenCalledWith({
      data: { operation: "manage_page", input, confirmed: true },
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("advertises and forwards all 35 ordered carousel images", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    runWrite.mockResolvedValue({ id: "post-id" });
    const tool = createAuthenticatedWebMcpTools(vi.fn()).find(
      (candidate) => candidate.name === "create_social_post",
    )!;
    expect(tool.inputSchema).toMatchObject({ properties: { media: { maxItems: 35 } } });
    const media = Array.from({ length: 35 }, (_, i) => ({
      key: `users/creator/image/${i}.jpg`,
      url: `https://bento.surf/cdn/users/creator/image/${i}.jpg`,
      name: `${i}.jpg`,
      mimeType: "image/jpeg",
      size: 123,
    }));
    const input = { body: "Complete carousel", media, connectionIds: [crypto.randomUUID()] };
    await tool.execute(input, { signal: new AbortController().signal });
    expect(runWrite).toHaveBeenCalledExactlyOnceWith({
      data: { operation: "create_social_post", input, confirmed: true },
    });
  });

  it("returns uploaded media and large-upload instructions to text-only WebMCP clients", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const tools = Object.fromEntries(
      createAuthenticatedWebMcpTools(vi.fn()).map((tool) => [tool.name, tool]),
    );
    const media = {
      key: "users/creator/image/photo.jpg",
      url: "https://bento.surf/cdn/users/creator/image/photo.jpg",
      name: "photo.jpg",
      mimeType: "image/jpeg",
      size: 123,
    };
    const upload = {
      uploadUrl: "https://mcp.bento.surf/api/mcp/media-upload",
      headers: { Authorization: "Bearer example-upload-ticket" },
      partSize: 8_388_608,
      partCount: 1,
      instructions: "PUT the part and POST its ETag.",
    };
    runWrite.mockResolvedValueOnce(media).mockResolvedValueOnce(upload);
    const signal = new AbortController().signal;

    const uploaded = (await tools.upload_media.execute(
      {
        sourceUrl: "https://example.com/photo.jpg",
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
        kind: "image",
      },
      { signal },
    )) as { content: Array<{ text: string }> };
    expect(JSON.parse(uploaded.content[1].text)).toEqual({ result: media });

    const prepared = (await tools.begin_media_upload.execute(
      { fileName: "clip.mp4", mimeType: "video/mp4", kind: "video", size: 123 },
      { signal },
    )) as { content: Array<{ text: string }> };
    expect(JSON.parse(prepared.content[1].text)).toEqual({ result: upload });
  });

  it("recovers existing uploaded media as readable WebMCP text", async () => {
    const media = {
      key: "users/creator/image/old.jpg",
      url: "https://app.bento.surf/cdn/users/creator/image/old.jpg",
      name: "old.jpg",
      mimeType: "image/jpeg",
      size: 123,
    };
    runRead.mockResolvedValue({ media: [media], nextCursor: null });
    const tool = createAuthenticatedWebMcpTools(vi.fn()).find(
      (candidate) => candidate.name === "list_uploaded_media",
    );
    expect(tool).toBeDefined();
    const result = (await tool!.execute(
      { limit: 10 },
      { signal: new AbortController().signal },
    )) as { content: Array<{ text: string }> };
    expect(JSON.parse(result.content[1].text)).toEqual({
      result: { media: [media], nextCursor: null },
    });
  });

  it("does not refresh after cancellation during a write", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const controller = new AbortController();
    runWrite.mockImplementation(async () => {
      controller.abort();
      return { id: "page-id" };
    });
    const refresh = vi.fn();
    const tool = createAuthenticatedWebMcpTools(refresh).find(
      (candidate) => candidate.name === "manage_page",
    );

    await expect(
      tool?.execute({ action: "create", name: "Press" }, { signal: controller.signal }),
    ).rejects.toThrow();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("advertises strict schemas matching the product, discount, calendar, and community contracts", () => {
    const tools = Object.fromEntries(
      createAuthenticatedWebMcpTools(vi.fn()).map((tool) => [tool.name, tool]),
    );
    const schema = (name: string) =>
      tools[name].inputSchema as {
        additionalProperties: boolean;
        properties: Record<string, Record<string, unknown>>;
        oneOf?: Array<{
          additionalProperties?: boolean;
          properties?: Record<string, Record<string, unknown>>;
          required?: string[];
        }>;
      };

    expect(schema("manage_product")).toEqual({
      type: "object",
      ...z.toJSONSchema(mcpProductMutationSchema, { io: "input" }),
    });
    expect(schema("manage_newsletter")).toEqual({
      type: "object",
      ...z.toJSONSchema(newsletterMutationInputSchema, { io: "input" }),
    });

    expect(schema("manage_discount_code")).toMatchObject({
      additionalProperties: false,
      properties: {
        action: { enum: ["save", "delete"] },
        discountType: { enum: ["percent", "fixed"] },
        discountValue: { type: "number" },
        productId: { format: "uuid" },
        startsAt: { format: "date-time" },
        expiresAt: { format: "date-time" },
        maxRedemptions: { type: ["number", "null"] },
        maxRedemptionsPerEmail: { type: "number" },
      },
    });
    expect(schema("manage_discount_code").properties).not.toHaveProperty("value");

    expect(schema("manage_calendar")).toMatchObject({
      additionalProperties: false,
      properties: {
        action: {
          enum: [
            "save_availability",
            "set_public_page",
            "rename_public_page",
            "set_review_visibility",
            "set_default_connection",
            "disconnect_connection",
          ],
        },
        type: { enum: ["google", "fathom"] },
        id: { format: "uuid" },
      },
    });

    expect(schema("manage_community")).toEqual({
      type: "object",
      ...z.toJSONSchema(communityMutationInputSchema, { io: "input" }),
    });
  });

  it("keeps action branches strict while allowing their runtime-supported optional fields", () => {
    const tools = Object.fromEntries(
      createAuthenticatedWebMcpTools(vi.fn()).map((tool) => [tool.name, tool]),
    );
    const variant = (toolName: string, action: string) => {
      const oneOf = (tools[toolName].inputSchema as { oneOf: Array<Record<string, unknown>> })
        .oneOf;
      return oneOf.find(
        (candidate) =>
          (candidate.properties as Record<string, { const?: string }>).action?.const === action,
      ) as {
        additionalProperties: boolean;
        properties: Record<string, Record<string, unknown>>;
        required: string[];
      };
    };
    const accepts = (schema: ReturnType<typeof variant>, input: Record<string, unknown>) =>
      schema.required.every((key) => key in input) &&
      Object.keys(input).every((key) => key in schema.properties) &&
      Object.entries(schema.properties).every(
        ([key, property]) => !("const" in property) || input[key] === property.const,
      );

    for (const toolName of [
      "manage_page",
      "manage_block",
      "manage_discount_code",
      "manage_order_bump",
      "manage_audience",
      "manage_calendar",
      "manage_earn",
    ]) {
      const oneOf = (
        tools[toolName].inputSchema as { oneOf: Array<{ additionalProperties: boolean }> }
      ).oneOf;
      expect(oneOf.every((schema) => schema.additionalProperties === false)).toBe(true);
      expect(oneOf.length).toBeGreaterThan(1);
    }

    const createPage = variant("manage_page", "create");
    expect(createPage.additionalProperties).toBe(false);
    expect(accepts(createPage, { action: "create", name: "Press", url: null })).toBe(true);
    expect(accepts(createPage, { action: "create", name: "Press", id: crypto.randomUUID() })).toBe(
      false,
    );

    const createProduct = variant("manage_product", "create");
    expect(createProduct.properties).toHaveProperty("addToBento");
    expect(createProduct.properties).toHaveProperty("pageId");
    expect(createProduct.properties).not.toHaveProperty("status");

    const inviteMember = variant("manage_community", "invite_member");
    expect(inviteMember.properties).toHaveProperty("notificationsEnabled");
    expect(inviteMember.properties).not.toHaveProperty("body");

    expect(variant("manage_audience", "create_list").properties.name).toMatchObject({
      maxLength: 80,
    });
    expect(variant("manage_community", "create_comment").properties.body).toMatchObject({
      maxLength: 3_000,
    });
  });

  it("advertises the same bounded scalar and collection inputs as runtime validation", () => {
    const tools = Object.fromEntries(
      createAuthenticatedWebMcpTools(vi.fn()).map((tool) => [tool.name, tool.inputSchema]),
    ) as Record<string, { properties: Record<string, Record<string, unknown>> }>;

    expect(tools.list_social_posts.properties.status.enum).toEqual([
      "draft",
      "scheduled",
      "publishing",
      "published",
      "partially_failed",
      "failed",
      "cancelled",
    ]);
    expect(
      (
        tools.create_social_post.properties.providerSettings as {
          properties: { instagram: { properties: Record<string, unknown> } };
        }
      ).properties.instagram.properties,
    ).toMatchObject({
      trialReel: { type: "boolean" },
      graduationStrategy: { enum: ["MANUAL", "SS_PERFORMANCE"], default: "MANUAL" },
    });
    expect(
      (
        tools.create_social_post.properties.providerSettings as {
          properties: { tiktok: { properties: Record<string, unknown> } };
        }
      ).properties.tiktok.properties,
    ).toMatchObject({
      privacyLevel: { type: "string" },
      autoAddMusic: { type: "boolean" },
    });
    expect(
      (
        tools.create_social_post.properties.providerSettings as {
          properties: { youtube: { properties: Record<string, unknown> } };
        }
      ).properties.youtube.properties,
    ).toMatchObject({
      youtubeFormat: { enum: ["short", "video"] },
      youtubePrivacy: { enum: ["private", "unlisted", "public"] },
      thumbnail: { type: "object" },
    });
    expect(tools.update_profile.properties.username).toMatchObject({
      minLength: 3,
      maxLength: 24,
      pattern: "^[a-z0-9_]+$",
    });
    expect(tools.save_auto_dm_automation.properties).toMatchObject({
      name: { minLength: 1, maxLength: 80 },
      keywords: { maxItems: 20, items: { minLength: 1, maxLength: 80 } },
      mediaIds: { maxItems: 100, items: { minLength: 1, maxLength: 255 } },
      publicReplyMessages: { maxItems: 3, items: { minLength: 1, maxLength: 300 } },
      replyButtonUrl: { maxLength: 2048 },
    });
    const autoDmVariants = (
      createAuthenticatedWebMcpTools(vi.fn()).find(
        (tool) => tool.name === "save_auto_dm_automation",
      )?.inputSchema as {
        oneOf: Array<{ properties: Record<string, Record<string, unknown>> }>;
      }
    ).oneOf;
    expect(
      autoDmVariants.find((item) => item.properties.platform.const === "instagram")?.properties
        .replyMessage,
    ).toMatchObject({ maxLength: 1_000 });
    expect(
      autoDmVariants.find((item) => item.properties.platform.const === "twitter")?.properties
        .replyMessage,
    ).toMatchObject({ maxLength: 10_000 });
    expect(tools.manage_audience.properties).toMatchObject({
      name: { minLength: 1, maxLength: 120 },
      description: { maxLength: 500 },
      subject: { minLength: 1, maxLength: 180 },
      previewText: { maxLength: 240 },
      body: { minLength: 1, maxLength: 50_000 },
    });
    expect(tools.manage_calendar.properties.name).toMatchObject({ minLength: 1, maxLength: 40 });
    const communityBranches = (
      tools.manage_community as unknown as {
        oneOf: Array<{ properties: Record<string, Record<string, unknown>> }>;
      }
    ).oneOf;
    const community = (action: string) =>
      communityBranches.find((branch) => branch.properties.action.const === action)!.properties;
    expect(community("invite_member")).toMatchObject({
      email: { maxLength: 254 },
      name: { maxLength: 120 },
    });
    expect(community("create_post")).toMatchObject({
      body: { minLength: 1, maxLength: 10_000 },
      resources: { maxItems: 5 },
    });
    expect(community("update_settings")).toMatchObject({
      welcomeMessage: { minLength: 1, maxLength: 2_000 },
      rules: { maxLength: 5_000 },
    });
    expect(tools.manage_earn.properties).toMatchObject({
      code: { minLength: 3, maxLength: 32 },
      currency: { pattern: "^[A-Za-z]{3}$" },
    });
  });
});

describe("creator browser parity discovery and completion", () => {
  beforeEach(() => {
    runRead.mockReset();
    runWrite.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());
  type Schema = {
    properties: Record<string, Schema>;
    required?: string[];
    enum?: string[];
    const?: string;
    [key: string]: unknown;
  };
  const tools = () =>
    Object.fromEntries(createAuthenticatedWebMcpTools(vi.fn()).map((tool) => [tool.name, tool]));
  const variant = (name: string, action: string) =>
    (
      tools()[name].inputSchema as {
        oneOf: Array<{ properties: Record<string, Schema>; required: string[] }>;
      }
    ).oneOf.find((branch) => branch.properties.action.const === action)!;
  it("advertises complete creates, genuine partial updates, priority DM/bundle and default currency", () => {
    const create = variant("manage_product", "create").properties.product;
    const update = variant("manage_product", "update").properties.product;
    expect(create.required).toEqual(
      expect.arrayContaining(["kind", "title", "pricing_type", "price_amount", "cta_label"]),
    );
    expect(create.required).not.toContain("currency");
    expect(create.properties.kind.enum).toEqual(expect.arrayContaining(["priority_dm", "bundle"]));
    expect(update.required ?? []).toEqual([]);
    expect(JSON.stringify(update)).not.toContain('"default"');
    expect(variant("manage_product", "set_default_currency").properties.currency.enum).toEqual(
      expect.arrayContaining(["usd", "inr", "aud", "cad", "eur", "gbp"]),
    );
  });
  it("advertises channel filtering, channel versions and branding from the shared community contract", () => {
    expect(tools().get_community_workspace.inputSchema).toMatchObject({
      properties: { channelId: { format: "uuid" } },
    });
    expect(variant("manage_community", "create_post").properties.channelId).toMatchObject({
      format: "uuid",
    });
    expect(variant("manage_community", "save_channel").required).toContain("expectedUpdatedAt");
    expect(variant("manage_community", "update_branding").properties).toHaveProperty(
      "communityCoverUrl",
    );
  });
  it("advertises app visibility, owned product details and publication lifecycle separately", () => {
    expect(variant("manage_page", "set_app_visibility").properties.system.enum).toContain(
      "priority_dm",
    );
    expect(tools().get_product.inputSchema).toMatchObject({ required: ["productId"] });
    expect(variant("manage_newsletter", "save_paid_offer").required).toEqual(
      expect.arrayContaining(["publicationId", "priceAmount", "billingInterval"]),
    );
    expect(variant("manage_newsletter", "create_publication").required).not.toContain("status");
    expect(tools().manage_newsletter.description).toMatch(/publication/i);
  });
  it("confirms newsletter changes, dispatches through the authenticated write and waits for refresh", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const refresh = vi.fn().mockResolvedValue(undefined);
    const tool = createAuthenticatedWebMcpTools(refresh).find(
      (tool) => tool.name === "manage_newsletter",
    )!;
    runWrite.mockResolvedValue({ publicationId: "publication", updated: true });
    const input = { action: "set_default", publicationId: "11111111-1111-4111-8111-111111111111" };
    await tool.execute(input, { signal: new AbortController().signal });
    expect(confirm).toHaveBeenCalledOnce();
    expect(runWrite).toHaveBeenCalledWith({
      data: { operation: "manage_newsletter", input, confirmed: true },
    });
    expect(refresh).toHaveBeenCalledOnce();
  });
});

it("does not dispatch newsletter lifecycle writes without approval or after cancellation", async () => {
  runWrite.mockReset();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const refresh = vi.fn();
  const tool = createAuthenticatedWebMcpTools(refresh).find(
    (candidate) => candidate.name === "manage_newsletter",
  )!;
  const input = { action: "set_default", publicationId: "11111111-1111-4111-8111-111111111111" };
  await expect(tool.execute(input, { signal: new AbortController().signal })).rejects.toThrow(
    "did not approve",
  );
  const controller = new AbortController();
  controller.abort();
  await expect(tool.execute(input, { signal: controller.signal })).rejects.toThrow();
  expect(confirm).toHaveBeenCalledOnce();
  expect(runWrite).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it("declares an object root for every authenticated WebMCP input schema", () => {
  for (const tool of createAuthenticatedWebMcpTools(vi.fn()))
    expect(tool.inputSchema).toMatchObject({ type: "object" });
});

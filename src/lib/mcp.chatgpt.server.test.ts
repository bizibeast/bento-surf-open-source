import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: vi.fn() },
}));

vi.mock("./plan.server", async () => ({
  ...(await vi.importActual<typeof import("./plan.server")>("./plan.server")),
  requirePlanEntitlement: vi.fn(),
  hasPlanEntitlement: vi.fn(async () => true),
}));

vi.mock("./request-security.server", async () => ({
  ...(await vi.importActual<typeof import("./request-security.server")>(
    "./request-security.server",
  )),
  enforceRequestRateLimit: vi.fn(),
}));

import { RequestHttpError } from "./request-security.server";
import type { ChatGptToolOperations } from "./mcp.chatgpt.server";
import { runDeterministicFreeTool } from "./mcp-free-text";
import {
  createChatGptMcpServer,
  handleBentoMcpRequest as handleInstanceMcpRequest,
} from "./mcp.server";

process.env.SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY ||= "test-publishable-key";

const authInfo: AuthInfo = {
  token: "test-bearer-token-that-is-long-enough",
  clientId: "test-client",
  scopes: ["openid", "email", "profile"],
  extra: { userId: "00000000-0000-4000-8000-000000000001" },
};

const PAGE = "00000000-0000-4000-8000-000000000010";
const BLOCK = "00000000-0000-4000-8000-000000000011";
const CONN = "00000000-0000-4000-8000-000000000012";
const POST = "00000000-0000-4000-8000-000000000013";
const AUTO = "00000000-0000-4000-8000-000000000014";

const READ_OPS = new Set([
  "readWorkspaceData",
  "getMcpPublishingPermissions",
  "listMcpFreeTools",
  "runMcpFreeTextTool",
  "getMcpPublicPostStats",
  "listMcpWorkspaces",
  "getBentoOverview",
  "getProfileWorkspace",
  "listPages",
  "listSocialAccounts",
  "getInstagramAudioCatalogForMcp",
  "listSocialPosts",
  "getSchedulerWorkspace",
  "getMcpContentBrain",
  "getMcpContentMedia",
  "listMcpUploadedMedia",
  "getAnalyticsWorkspace",
  "listAutoDmAutomations",
  "readInstagramDmHourlyLimit",
]);
const WRITE_OPS = new Set([
  "runMcpFreeAiTool",
  "runMcpFreeMediaTool",
  "runMcpFreeImageTool",
  "transcribeMcpFreeAudio",
  "mutatePage",
  "mutateBlock",
  "reorderPages",
  "saveSocialPostForUser",
  "manageScheduler",
  "uploadMedia",
  "beginMcpMediaUpload",
  "saveAutoDmAutomation",
  "writeInstagramDmHourlyLimit",
  "setAutoDmEnabled",
  "deleteAutoDmAutomation",
]);

const TYPE_KEYS = new Set(["$ref", "allOf", "anyOf", "const", "enum", "oneOf", "type"]);
const SCHEMA_MAP_KEYS = new Set([
  "$defs",
  "definitions",
  "dependentSchemas",
  "patternProperties",
  "properties",
]);
const SCHEMA_ARRAY_KEYS = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
const SCHEMA_CHILD_KEYS = new Set([
  "additionalProperties",
  "contains",
  "else",
  "if",
  "items",
  "not",
  "propertyNames",
  "then",
  "unevaluatedItems",
  "unevaluatedProperties",
]);
const COMMERCE_NAMES =
  /store|product|discount|order_bump|earn|checkout|payment|booking|tip_jar|commerce|manage_/i;
const COMMERCE_FIELDS =
  /^(action|productId|price_amount|discountType|discountValue|checkout|payment|booking|orderBump|earn)$/;

type ListedTool = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function resolvePointer(root: unknown, ref: string) {
  if (!ref.startsWith("#/")) return undefined;
  let current = root;
  for (const part of ref.slice(2).split("/")) {
    if (!isRecord(current)) return undefined;
    current = current[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return current;
}

function schemaProblems(schema: unknown, path: string, root: unknown, problems: string[]) {
  if (Array.isArray(schema)) {
    schema.forEach((item, index) => schemaProblems(item, `${path}[${index}]`, root, problems));
    return;
  }
  if (!isRecord(schema)) return;
  if ("$schema" in schema) problems.push(`${path} declares $schema`);
  if (typeof schema.$ref === "string") {
    if (resolvePointer(root, schema.$ref) === undefined)
      problems.push(`${path} has unresolved $ref ${schema.$ref}`);
  } else if (![...TYPE_KEYS].some((key) => key in schema)) {
    problems.push(`${path} has no explicit type`);
  }
  if (typeof schema.pattern === "string" && schema.pattern.length > 120) {
    problems.push(`${path} pattern is ${schema.pattern.length} characters`);
  }
  if (schema.type === "object" && isRecord(schema.properties)) {
    if (!Array.isArray(schema.required)) problems.push(`${path} object is missing required`);
    for (const key of Object.keys(schema.properties)) {
      if (key === "action" || COMMERCE_FIELDS.test(key))
        problems.push(`${path} has disallowed field ${key}`);
    }
  }
  for (const [key, value] of Object.entries(schema)) {
    if (key === "$ref") continue;
    if (SCHEMA_MAP_KEYS.has(key) && isRecord(value)) {
      for (const [childKey, child] of Object.entries(value))
        schemaProblems(child, `${path}.${key}.${childKey}`, root, problems);
    } else if (SCHEMA_ARRAY_KEYS.has(key) && Array.isArray(value)) {
      value.forEach((item, index) =>
        schemaProblems(item, `${path}.${key}[${index}]`, root, problems),
      );
    } else if (SCHEMA_CHILD_KEYS.has(key)) {
      schemaProblems(value, `${path}.${key}`, root, problems);
    }
  }
}

async function payload(response: Response) {
  const body = await response.text();
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    const data = body
      .split("\n")
      .find((line) => line.startsWith("data: "))
      ?.slice(6);
    return JSON.parse(data || "null");
  }
  return JSON.parse(body);
}

function rpc(url: string, id: number, method: string, params: unknown) {
  return new Request(url, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${authInfo.token}`,
      "content-type": "application/json",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

function fakeOperations() {
  const calls: { name: string; args: unknown[] }[] = [];
  const record =
    <T>(name: string, value: T) =>
    async (...args: unknown[]) => {
      calls.push({ name, args });
      return value;
    };
  const pages = {
    pages: [{ id: PAGE, name: "Home", slug: "home" }],
    blocks: [
      { id: BLOCK, page_id: PAGE, type: "heading", content: { text: "Hi" } },
      { id: "commerce-block", page_id: PAGE, type: "commerce", content: { title: "Kit" } },
      { id: "booking-block", page_id: null, type: "booking" },
      { id: "tip-block", page_id: PAGE, type: "tip_jar" },
    ],
  };
  const operations = {
    readWorkspaceData: record("readWorkspaceData", {
      collection: "brain_items" as const,
      items: [],
      nextCursor: null,
      hasMore: false,
      readFrom: "stored" as const,
    }),
    getMcpPublicPostStats: record("getMcpPublicPostStats", {
      status: "partial",
      metrics: [{ key: "likes", value: 0 }],
    }),
    listMcpFreeTools: () => {
      calls.push({ name: "listMcpFreeTools", args: [] });
      return [];
    },
    runMcpFreeTextTool: (input: Parameters<typeof runDeterministicFreeTool>[0]) => {
      calls.push({ name: "runMcpFreeTextTool", args: [input] });
      return runDeterministicFreeTool(input);
    },
    runMcpFreeAiTool: record("runMcpFreeAiTool", {
      outputs: ["One"],
      provider: "workers-ai" as const,
    }),
    runMcpFreeMediaTool: record("runMcpFreeMediaTool", {
      kind: "download",
      items: [],
      expiresInSeconds: 90,
    }),
    runMcpFreeImageTool: record("runMcpFreeImageTool", {
      toolSlug: "image-compressor" as const,
      images: [],
    }),
    transcribeMcpFreeAudio: record("transcribeMcpFreeAudio", {
      transcript: "Hello",
      wordCount: 1,
      segments: [],
    }),
    getMcpPublishingPermissions: record("getMcpPublishingPermissions", {
      workspaceId: String(authInfo.extra!.userId),
      mode: "ask" as const,
      scheduleWithoutConfirmation: false,
      publishWithoutConfirmation: false,
      updatedAt: null,
      scope: "social_posts",
      clientApprovalRequired: "Client settings apply.",
    }),
    listMcpWorkspaces: record("listMcpWorkspaces", [
      { id: String(authInfo.extra!.userId), username: "ada", status: "active" },
    ]),
    resolveMcpWorkspaceId: async (authUserId: string, requestedId?: string) =>
      requestedId ?? authUserId,
    getBentoOverview: record("getBentoOverview", {
      profile: { username: "ada" },
      plan: { id: "creator", name: "Creator" },
      counts: { pages: 1, products: 4, bookings: 2, socialPosts: 3 },
      features: {
        pages: "https://mcp.example.com/link",
        products: "https://mcp.example.com/store",
        bookings: "https://mcp.example.com/calendar",
        scheduler: "https://mcp.example.com/post-scheduler",
        community: "https://mcp.example.com/community",
      },
    }),
    getProfileWorkspace: record("getProfileWorkspace", {
      profile: { username: "ada" },
      plan: "creator",
      paymentAccounts: [{ provider: "stripe", charges_enabled: true }],
    }),
    listPages: record("listPages", pages),
    mutatePage: record("mutatePage", { id: PAGE }),
    mutateBlock: record("mutateBlock", { id: BLOCK }),
    reorderPages: record("reorderPages", { ok: true }),
    listSocialAccounts: record("listSocialAccounts", []),
    getInstagramAudioCatalogForMcp: record("getInstagramAudioCatalogForMcp", {
      connected: false as const,
      tracks: [],
      nextStep: "Connect with Facebook",
      connectionId: CONN,
      type: "music" as const,
      query: "",
      mode: "trending" as const,
      observedAt: "2026-11-22T00:00:00Z",
      limitations: [],
    }),
    listSocialPosts: record("listSocialPosts", {
      posts: [
        {
          id: POST,
          body: "Exact platform post",
          created_at: "2026-10-19T00:00:00Z",
          targets: [
            {
              provider: "instagram",
              id: AUTO,
              connection_id: CONN,
              remote_post_id: null,
              remote_post_url: null,
              provider_settings: { bodyOverride: "Reel caption", trialReel: true },
            },
          ],
        },
      ],
      pagination: { limit: 30, hasMore: true, nextCursor: "next-page" },
      filters: { status: null, dateField: "published_at" as const, cursor: undefined },
      provenance: {
        source: "stored_scheduler",
        observedAt: "2026-10-22T00:00:00Z",
        dateSemantics: "Destination published_at",
        targets: "matching",
        metrics: "stored",
      },
    }),
    saveSocialPostForUser: record("saveSocialPostForUser", { id: POST }),
    getSchedulerWorkspace: record("getSchedulerWorkspace", {
      postingSchedule: { timezone: "UTC", slots: [] },
      posts: [
        { id: POST, status: "scheduled", body: "Later" },
        { id: "draft-post", status: "draft", body: "Not yet" },
      ],
      accounts: [{ id: CONN }],
    }),
    manageScheduler: record("manageScheduler", { postingSchedule: { timezone: "UTC" } }),
    getMcpContentBrain: record("getMcpContentBrain", { profile: {} }),
    getMcpContentMedia: record("getMcpContentMedia", { items: [] }),
    uploadMedia: record("uploadMedia", { id: "media" }),
    beginMcpMediaUpload: record("beginMcpMediaUpload", {
      uploadUrl: "https://app.bento.surf/upload",
    }),
    listMcpUploadedMedia: record("listMcpUploadedMedia", { media: [], nextCursor: null }),
    getAnalyticsWorkspace: record("getAnalyticsWorkspace", {
      range: "30d",
      site: { views: 1 },
      dataAccess: { tool: "read_workspace_data" },
    }),
    listAutoDmAutomations: record("listAutoDmAutomations", []),
    readInstagramDmHourlyLimit: record("readInstagramDmHourlyLimit", {
      connectionId: CONN,
      hourlyLimit: 20,
      usedThisHour: 5,
      queued: 0,
      nextAttemptAt: null,
    }),
    writeInstagramDmHourlyLimit: record("writeInstagramDmHourlyLimit", {
      connectionId: CONN,
      hourlyLimit: 30,
    }),
    saveAutoDmAutomation: record("saveAutoDmAutomation", { id: AUTO }),
    setAutoDmEnabled: record("setAutoDmEnabled", { id: AUTO, enabled: false }),
    deleteAutoDmAutomation: record("deleteAutoDmAutomation", { id: AUTO, deleted: true }),
  } satisfies ChatGptToolOperations;
  return { calls, operations };
}

function chatGptHandler(operations: ChatGptToolOperations) {
  return createMcpHandler(() =>
    createChatGptMcpServer(authInfo, "https://mcp.example.com", operations),
  );
}

async function listedTools(operations = fakeOperations().operations) {
  const response = await chatGptHandler(operations).fetch(
    rpc("https://mcp.example.com/chatgpt/mcp", 1, "tools/list", {}),
    { authInfo },
  );
  expect(response.status, await response.clone().text()).toBe(200);
  return (await payload(response)).result.tools as ListedTool[];
}

const samples: Record<string, Record<string, unknown>> = {
  get_public_post_stats: { url: "https://instagram.com/reel/exact" },
  transcribe_free_audio: { fileName: "a.wav", mimeType: "audio/wav", base64: "UklGRg==" },
  get_bento_overview: {},
  list_workspaces: {},
  get_publishing_permissions: {},
  get_profile: {},
  list_pages: {},
  get_page: { id: PAGE },
  create_page: { name: "About" },
  update_page: { id: PAGE, name: "About" },
  reorder_pages: { pageIds: [PAGE] },
  delete_page: { id: PAGE },
  list_page_blocks: {},
  get_page_block: { id: BLOCK },
  create_page_block: { type: "heading" },
  update_page_block: { id: BLOCK, content: { text: "Hi" } },
  reorder_page_blocks: { items: [{ id: BLOCK, x: 0, y: 0, width: 2, height: 2, position: 0 }] },
  delete_page_block: { id: BLOCK },
  list_social_accounts: {},
  get_instagram_audio_catalog: { connectionId: CONN },
  list_social_posts: {},
  read_brain_documents: {},
  list_social_performance: {},
  draft_social_post: { body: "Hello" },
  schedule_social_post: {
    body: "Hello",
    connectionIds: [CONN],
    scheduledAt: "2030-01-01T00:00:00+00:00",
  },
  update_social_post: { id: POST, body: "Hello", connectionIds: [CONN], media: [] },
  cancel_social_post: { id: POST },
  get_content_calendar: {},
  update_content_calendar: {
    schedule: { timezone: "UTC", slots: [{ day: 1, time: "09:00" }] },
  },
  get_content_brain: {},
  get_content_media: {},
  upload_media: {
    fileName: "a.png",
    mimeType: "image/png",
    kind: "image",
    sourceUrl: "https://example.com/a.png",
  },
  begin_media_upload: { fileName: "a.png", mimeType: "image/png", kind: "image", size: 1024 },
  list_uploaded_media: {},
  get_analytics: {},
  list_auto_dm_automations: {},
  get_instagram_dm_hourly_limit: { connectionId: CONN },
  set_instagram_dm_hourly_limit: { connectionId: CONN, hourlyLimit: 30 },
  create_auto_dm_automation: {
    platform: "instagram",
    connectionId: CONN,
    name: "Welcome",
    triggerType: "keyword",
    replyMessage: "Hi",
  },
  update_auto_dm_automation: { platform: "instagram", id: AUTO, name: "Welcome" },
  set_auto_dm_enabled: { platform: "instagram", id: AUTO, enabled: false },
  delete_auto_dm_automation: { platform: "instagram", id: AUTO },
};

describe("ChatGPT MCP catalog", () => {
  it("lists one operation per tool, with strict schemas and explicit annotations", async () => {
    const tools = await listedTools();
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("transcribe_free_audio");
    expect(names).not.toEqual(
      expect.arrayContaining([
        "list_free_tools",
        "run_free_text_tool",
        "run_free_ai_tool",
        "run_free_media_tool",
        "run_free_image_tool",
      ]),
    );
    expect(names).toContain("get_public_post_stats");
    expect(names.filter((name) => COMMERCE_NAMES.test(name))).toEqual([]);
    expect(names.some((name) => name.startsWith("manage_"))).toBe(false);

    const problems: string[] = [];
    for (const tool of tools) {
      expect(tool.title?.trim(), tool.name).toBeTruthy();
      expect(tool.annotations?.title, tool.name).toBe(tool.title);
      const annotations = tool.annotations || {};
      for (const key of [
        "readOnlyHint",
        "destructiveHint",
        "idempotentHint",
        "openWorldHint",
      ] as const) {
        if (typeof annotations[key] !== "boolean")
          problems.push(`${tool.name} ${key} is ${String(annotations[key])}`);
      }
      if (tool.inputSchema.type !== "object")
        problems.push(`${tool.name} inputSchema type is ${String(tool.inputSchema.type)}`);
      schemaProblems(tool.inputSchema, tool.name, tool.inputSchema, problems);
      if (tool.annotations?.readOnlyHint === true) {
        if (tool.annotations.destructiveHint !== false)
          problems.push(`${tool.name} read is destructive`);
        if (tool.annotations.idempotentHint !== true)
          problems.push(`${tool.name} read is not idempotent`);
        if (
          tool.annotations.openWorldHint !==
          ["get_instagram_audio_catalog", "get_public_post_stats"].includes(tool.name)
        )
          problems.push(`${tool.name} read has an incorrect open-world hint`);
      }
    }
    expect(problems).toEqual([]);

    for (const name of [
      "create_page",
      "update_page",
      "reorder_pages",
      "delete_page",
      "create_page_block",
      "update_page_block",
      "reorder_page_blocks",
      "delete_page_block",
    ]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.openWorldHint).toBe(true);
    }

    const blockTool = tools.find((tool) => tool.name === "create_page_block");
    const typeEnum = (blockTool?.inputSchema.properties as { type?: { enum?: string[] } })?.type
      ?.enum;
    expect(typeEnum).not.toEqual(expect.arrayContaining(["commerce", "booking", "tip_jar"]));
    for (const name of [
      "schedule_social_post",
      "create_auto_dm_automation",
      "update_auto_dm_automation",
      "set_auto_dm_enabled",
      "delete_auto_dm_automation",
    ]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.openWorldHint).toBe(true);
    }
    expect(tools.find((tool) => tool.name === "draft_social_post")?.annotations).toMatchObject({
      readOnlyHint: false,
      openWorldHint: false,
      destructiveHint: false,
    });
    expect(tools.find((tool) => tool.name === "cancel_social_post")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    for (const name of [
      "create_page",
      "update_page",
      "reorder_pages",
      "create_page_block",
      "reorder_page_blocks",
      "create_auto_dm_automation",
      "set_auto_dm_enabled",
    ]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.destructiveHint).toBe(false);
    }
    for (const name of [
      "delete_page",
      "delete_page_block",
      "update_page_block",
      "update_social_post",
      "delete_auto_dm_automation",
    ]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.destructiveHint).toBe(true);
    }
  });

  it("adds creator intelligence to the Brain tool without growing the curated catalog", async () => {
    const before = await listedTools();
    vi.stubEnv("BENTO_V2_CREATOR_INTELLIGENCE_ENABLED", "true");
    try {
      const { operations, calls } = fakeOperations();
      const requested = "00000000-0000-4000-8000-000000000099";
      operations.resolveMcpWorkspaceId = vi
        .fn()
        .mockRejectedValue(new Error("Forbidden workspace"));
      const tools = await listedTools(operations);
      expect(tools.map(({ name }) => name)).toEqual(before.map(({ name }) => name));
      expect(tools.find(({ name }) => name === "get_content_brain")?.inputSchema).toMatchObject({
        properties: { view: {}, workspaceId: {}, query: {} },
      });

      const handler = chatGptHandler(operations);
      const response = await handler.fetch(
        rpc("https://mcp.example.com/chatgpt/mcp", 2, "tools/call", {
          name: "get_content_brain",
          arguments: { view: "creator_intelligence", workspaceId: requested },
        }),
        { authInfo },
      );
      expect((await payload(response)).result.isError).toBe(true);
      expect(operations.resolveMcpWorkspaceId).toHaveBeenCalledWith(
        authInfo.extra?.userId,
        requested,
      );
      expect(calls.find(({ name }) => name === "getMcpContentBrain")).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps read-only tools off write handlers and matches the other annotations", async () => {
    const { calls, operations } = fakeOperations();
    const tools = await listedTools(operations);
    expect(Object.keys(samples).sort()).toEqual(tools.map((tool) => tool.name).sort());
    const handler = chatGptHandler(operations);
    for (const tool of tools) {
      const start = calls.length;
      const response = await handler.fetch(
        rpc("https://mcp.example.com/chatgpt/mcp", 2, "tools/call", {
          name: tool.name,
          arguments: samples[tool.name],
        }),
        { authInfo },
      );
      const body = await payload(response);
      expect(body.error, JSON.stringify(body.error || body.result)).toBeUndefined();
      expect(body.result?.isError, JSON.stringify(body.result)).toBeFalsy();
      const used = calls.slice(start).map((call) => call.name);
      if (tool.annotations?.readOnlyHint === true) {
        expect(
          used.filter((name) => !READ_OPS.has(name)),
          tool.name,
        ).toEqual([]);
      } else {
        expect(
          used.some((name) => WRITE_OPS.has(name)),
          `${tool.name} called ${used.join(",")}`,
        ).toBe(true);
      }
    }

    const saves = calls.filter((call) => call.name === "saveSocialPostForUser");
    expect(saves).toHaveLength(3);
    for (const save of saves) {
      expect(save.args[1]).toMatchObject({ publishNow: false });
    }
    expect(saves.map((save) => (save.args[1] as { asDraft: boolean }).asDraft)).toEqual([
      true,
      false,
      true,
    ]);
    expect(calls.find((call) => call.name === "manageScheduler")?.args[1]).toMatchObject({
      action: "cancel_post",
      id: POST,
    });
    const create = calls.find(
      (call) => call.name === "saveAutoDmAutomation" && !(call.args[2] as { id?: string }).id,
    );
    expect(create?.args[2]).toMatchObject({ enabled: false });
  });

  it("keeps the shared paginated post shape readable and forwards publication filters", async () => {
    const { operations, calls } = fakeOperations();
    const handler = chatGptHandler(operations);
    const response = await handler.fetch(
      rpc("https://mcp.example.com/chatgpt/mcp", 3, "tools/call", {
        name: "list_social_posts",
        arguments: {
          provider: "instagram",
          targetStatus: "published",
          dateFrom: "2026-10-18T18:30:00Z",
          dateTo: "2026-10-19T18:30:00Z",
          cursor: "previous-page",
        },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(result.content[0].text).toContain("Found 1 social post(s)");
    expect(result.structuredContent.posts).toEqual([
      expect.objectContaining({ id: POST, body: "Exact platform post" }),
    ]);
    expect(result.structuredContent.pagination).toMatchObject({
      hasMore: true,
      nextCursor: "next-page",
    });
    expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
    expect(result.content[1].text).toContain("Reel caption");
    expect(calls.find((call) => call.name === "listSocialPosts")?.args[3]).toMatchObject({
      provider: "instagram",
      targetStatus: "published",
      cursor: "previous-page",
      dateField: "published_at",
    });
  });

  it("schedules ChatGPT social posts in the requested workspace", async () => {
    const { calls, operations } = fakeOperations();
    const handler = chatGptHandler(operations);
    const brandId = "00000000-0000-4000-8000-000000000002";
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await handler.fetch(
        rpc("https://mcp.example.com/chatgpt/mcp", 3, "tools/call", { name, arguments: arguments_ }),
        { authInfo },
      );
      return payload(response);
    };

    const listed = await call("list_workspaces", {});
    expect(listed.result.structuredContent.workspaces[0].username).toBe("ada");
    await call("list_social_accounts", { workspaceId: brandId });
    const scheduled = await call("schedule_social_post", {
      workspaceId: brandId,
      body: "Bento Surf update",
      connectionIds: [CONN],
      scheduledAt: "2030-01-01T00:00:00+00:00",
    });

    expect(scheduled.result.isError).not.toBe(true);
    expect(scheduled.result.structuredContent.workspaceId).toBe(brandId);
    expect(calls.find((entry) => entry.name === "listSocialAccounts")?.args[0]).toBe(brandId);
    expect(calls.find((entry) => entry.name === "saveSocialPostForUser")?.args[0]).toBe(brandId);
  });

  it("exposes and forwards TikTok carousel settings when scheduling through ChatGPT MCP", async () => {
    const { calls, operations } = fakeOperations();
    const listed = await listedTools(operations);
    const schedule = listed.find((tool) => tool.name === "schedule_social_post")!;
    expect(schedule.inputSchema).toMatchObject({
      properties: {
        providerSettings: {
          properties: {
            tiktok: {
              properties: {
                privacyLevel: { type: "string" },
                autoAddMusic: { type: "boolean" },
              },
            },
          },
        },
      },
    });
    const media = [1, 2].map((index) => ({
      key: `users/${authInfo.extra!.userId}/image/carousel-${index}.jpg`,
      url: `https://app.bento.surf/cdn/carousel-${index}.jpg`,
      name: `carousel-${index}.jpg`,
      mimeType: "image/jpeg",
      size: 1024,
    }));
    const response = await chatGptHandler(operations).fetch(
      rpc("https://mcp.example.com/chatgpt/mcp", 3, "tools/call", {
        name: "schedule_social_post",
        arguments: {
          body: "A photo carousel",
          connectionIds: [CONN],
          scheduledAt: "2030-01-01T00:00:00+00:00",
          media,
          providerSettings: { tiktok: { privacyLevel: "SELF_ONLY", autoAddMusic: true } },
        },
      }),
      { authInfo },
    );
    expect((await payload(response)).result.isError).not.toBe(true);
    expect(calls.find((call) => call.name === "saveSocialPostForUser")?.args[1]).toMatchObject({
      media,
      providerSettings: { tiktok: { privacyLevel: "SELF_ONLY", autoAddMusic: true } },
      asDraft: false,
      publishNow: false,
    });
  });

  it("preserves Instagram AI disclosure through the strict scheduling schema", async () => {
    const { calls, operations } = fakeOperations();
    const response = await chatGptHandler(operations).fetch(
      rpc("https://mcp.example.com/chatgpt/mcp", 3, "tools/call", {
        name: "schedule_social_post",
        arguments: {
          body: "AI illustration",
          connectionIds: [CONN],
          scheduledAt: "2030-01-01T00:00:00+00:00",
          providerSettings: { instagram: { isAiGenerated: true } },
        },
      }),
      { authInfo },
    );
    expect((await payload(response)).result.isError).not.toBe(true);
    expect(calls.find((call) => call.name === "saveSocialPostForUser")?.args[1]).toMatchObject({
      providerSettings: { instagram: { isAiGenerated: true } },
    });
  });

  it("checks the selected workspace's standing permission again before every schedule write", async () => {
    const { calls, operations } = fakeOperations();
    let mode: "ask" | "always_allow" = "always_allow";
    const permission = vi.fn(async (workspaceId: string) => ({
      workspaceId,
      mode,
      scheduleWithoutConfirmation: mode === "always_allow",
      publishWithoutConfirmation: mode === "always_allow",
      updatedAt: null,
      scope: "Social posts",
      clientApprovalRequired: "Client controls apply",
    }));
    const handler = chatGptHandler({ ...operations, getMcpPublishingPermissions: permission });
    const selectedId = "00000000-0000-4000-8000-000000000099";
    const call = async (name: string) =>
      payload(
        await handler.fetch(
          rpc("https://mcp.example.com/chatgpt/mcp", 4, "tools/call", {
            name,
            arguments: {
              ...(name === "update_social_post" ? { id: POST } : {}),
              workspaceId: selectedId,
              authorization: "standing_permission",
              body: "Approved work",
              connectionIds: [CONN],
              media: [],
              scheduledAt: "2030-01-01T00:00:00+00:00",
            },
          }),
          { authInfo },
        ),
      );
    expect((await call("schedule_social_post")).result.isError).not.toBe(true);
    expect(permission).toHaveBeenCalledWith(selectedId);
    expect(calls.filter((call) => call.name === "saveSocialPostForUser")).toHaveLength(1);
    mode = "ask";
    expect((await call("schedule_social_post")).result.isError).toBe(true);
    expect((await call("update_social_post")).result.isError).toBe(true);
    expect(calls.filter((call) => call.name === "saveSocialPostForUser")).toHaveLength(1);
  });

  it("exposes and forwards YouTube Shorts settings when scheduling through ChatGPT MCP", async () => {
    const { calls, operations } = fakeOperations();
    const listed = await listedTools(operations);
    const schedule = listed.find((tool) => tool.name === "schedule_social_post")!;
    expect(schedule.inputSchema).toMatchObject({
      properties: {
        providerSettings: {
          properties: {
            youtube: {
              properties: {
                youtubeFormat: { enum: ["short", "video"] },
                youtubePrivacy: { enum: ["private", "unlisted", "public"] },
                thumbnail: { type: "object" },
              },
            },
          },
        },
      },
    });
    const video = {
      key: "users/creator/video/short.mp4",
      url: "https://app.bento.surf/cdn/short.mp4",
      name: "short.mp4",
      mimeType: "video/mp4",
      size: 1024,
    };
    const response = await chatGptHandler(operations).fetch(
      rpc("https://mcp.example.com/chatgpt/mcp", 4, "tools/call", {
        name: "schedule_social_post",
        arguments: {
          body: "Short caption",
          title: "Short title",
          connectionIds: [CONN],
          scheduledAt: "2030-01-01T00:00:00+00:00",
          media: [video],
          providerSettings: {
            youtube: {
              youtubeFormat: "short",
              youtubePrivacy: "private",
              description: "Full description",
            },
          },
        },
      }),
      { authInfo },
    );
    expect((await payload(response)).result.isError).not.toBe(true);
    expect(calls.find((call) => call.name === "saveSocialPostForUser")?.args[1]).toMatchObject({
      media: [video],
      providerSettings: {
        youtube: {
          youtubeFormat: "short",
          youtubePrivacy: "private",
          description: "Full description",
        },
      },
    });
  });

  it("lets ChatGPT MCP recover existing uploaded media without reuploading it", async () => {
    const media = {
      key: "users/creator/image/old.jpg",
      url: "https://app.bento.surf/cdn/users/creator/image/old.jpg",
      name: "old.jpg",
      mimeType: "image/jpeg",
      size: 123,
    };
    const listMcpUploadedMedia = vi.fn(async () => ({ media: [media], nextCursor: null }));
    const { operations } = fakeOperations();
    const handler = chatGptHandler({ ...operations, listMcpUploadedMedia });
    const response = await handler.fetch(
      rpc("https://mcp.example.com/chatgpt/mcp", 5, "tools/call", {
        name: "list_uploaded_media",
        arguments: { limit: 10 },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[1].text)).toEqual({
      workspaceId: authInfo.extra!.userId,
      media: [media],
      nextCursor: null,
    });
    expect(listMcpUploadedMedia).toHaveBeenCalledWith(
      authInfo.extra!.userId,
      "https://mcp.example.com",
      undefined,
      10,
    );
  });

  it("hides commerce records from reads and refuses commerce block edits", async () => {
    const { calls, operations } = fakeOperations();
    const handler = chatGptHandler(operations);
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await handler.fetch(
        rpc("https://mcp.example.com/chatgpt/mcp", 3, "tools/call", {
          name,
          arguments: arguments_,
        }),
        { authInfo },
      );
      return payload(response);
    };

    const overview = await call("get_bento_overview", {});
    expect(overview.result.structuredContent.overview.counts.products).toBeUndefined();
    expect(overview.result.structuredContent.overview.counts.bookings).toBeUndefined();
    expect(overview.result.structuredContent.overview.features.products).toBeUndefined();
    expect(JSON.stringify(overview.result)).not.toContain("/store");

    const profile = await call("get_profile", {});
    expect(JSON.stringify(profile.result)).not.toContain("paymentAccounts");
    expect(JSON.stringify(profile.result)).not.toContain("stripe");

    const analytics = await call("get_analytics", {});
    expect(analytics.result.structuredContent.analytics.dataAccess.tool).toBe(
      "list_social_performance",
    );
    expect(analytics.result.structuredContent.analytics.site).toEqual({ views: 1 });

    const blocks = await call("list_page_blocks", {});
    expect(
      blocks.result.structuredContent.blocks.map((block: { type: string }) => block.type),
    ).toEqual(["heading"]);

    const calendar = await call("get_content_calendar", {});
    expect(calendar.result.structuredContent.calendar.scheduledPosts).toEqual([
      { id: POST, status: "scheduled", body: "Later" },
    ]);

    const before = calls.filter((entry) => entry.name === "mutateBlock").length;
    const blocked = await call("update_page_block", {
      id: "commerce-block",
      content: { title: "Kit" },
    });
    expect(blocked.result.isError).toBe(true);
    expect(calls.filter((entry) => entry.name === "mutateBlock")).toHaveLength(before);

    const rejected = await call("create_page_block", { type: "commerce" });
    expect(rejected.result.isError).toBe(true);
    expect(calls.filter((entry) => entry.name === "mutateBlock")).toHaveLength(before);
  });

  it("serves ChatGPT OAuth metadata, CORS, and invalid_token without changing /mcp", async () => {
    const previous = process.env.SUPABASE_URL;
    process.env.SUPABASE_URL = "https://example.supabase.co";
    try {
      const metadata = await handleBentoMcpRequest(
        new Request("https://mcp.example.com/.well-known/oauth-protected-resource/chatgpt/mcp"),
      );
      expect(metadata?.status).toBe(200);
      await expect(metadata?.json()).resolves.toMatchObject({
        resource: "https://mcp.example.com/chatgpt/mcp",
        authorization_servers: ["https://example.supabase.co/auth/v1"],
        bearer_methods_supported: ["header"],
      });

      const legacy = await handleBentoMcpRequest(
        new Request("https://mcp.example.com/.well-known/oauth-protected-resource"),
      );
      await expect(legacy?.json()).resolves.toMatchObject({
        resource: "https://mcp.example.com/mcp",
      });
    } finally {
      process.env.SUPABASE_URL = previous;
    }

    const denied = await handleBentoMcpRequest(
      rpc("https://mcp.example.com/chatgpt/mcp", 1, "tools/list", {}),
      async () => {
        throw new RequestHttpError(401, "Unauthorized");
      },
    );
    expect(denied?.status).toBe(401);
    const header = denied?.headers.get("www-authenticate") ?? "";
    expect(header).toContain('error="invalid_token"');
    expect(header).toContain(
      'resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/chatgpt/mcp"',
    );

    const malformed = await handleBentoMcpRequest(
      new Request("https://mcp.example.com/chatgpt/mcp", {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          authorization: "Bearer aaaaaaaa.bbbbbbbb.cccccccc",
          "content-type": "application/json",
          "mcp-protocol-version": "2025-06-18",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "probe", version: "1.0.0" },
          },
        }),
      }),
    );
    expect(malformed?.status).toBe(401);
    expect(malformed?.headers.get("www-authenticate")).toContain('error="invalid_token"');

    const blocked = await handleBentoMcpRequest(
      new Request("https://mcp.example.com/chatgpt/mcp", {
        method: "POST",
        headers: { origin: "https://evil.example", "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(blocked?.status).toBe(403);

    const cors = await handleBentoMcpRequest(
      new Request("https://mcp.example.com/chatgpt/mcp", {
        method: "POST",
        headers: {
          origin: "https://chatgpt.com",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${authInfo.token}`,
          "content-type": "application/json",
          "mcp-protocol-version": "2025-06-18",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "chatgpt", version: "1.0.0" },
          },
        }),
      }),
      async () => authInfo,
    );
    expect(cors?.status).toBe(200);
    expect(cors?.headers.get("access-control-allow-origin")).toBe("https://chatgpt.com");
    const initialized = await payload(cors!);
    expect(initialized.result.serverInfo).toMatchObject({ name: "bento", version: "1.1.0" });

    const legacyTools = await handleBentoMcpRequest(
      rpc("https://mcp.example.com/mcp", 1, "tools/list", {}),
      async () => authInfo,
    );
    const legacyBody = await payload(legacyTools!);
    const legacyNames = legacyBody.result.tools.map((tool: { name: string }) => tool.name);
    expect(legacyBody.result.serverInfo).toBeUndefined();
    expect(legacyNames).toEqual(
      expect.arrayContaining([
        "manage_product",
        "manage_discount_code",
        "manage_order_bump",
        "get_store_workspace",
        "list_bookings",
        "create_social_post",
      ]),
    );
    expect(legacyNames).toContain("draft_social_post");

    const legacyInitialize = await handleBentoMcpRequest(
      rpc("https://mcp.example.com/mcp", 1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "claude", version: "1.0.0" },
      }),
      async () => authInfo,
    );
    expect((await payload(legacyInitialize!)).result.serverInfo).toMatchObject({
      name: "bento",
      version: "1.0.0",
    });
  });

  it("matches the submission table to the live tool list", () => {
    return listedTools().then((tools) => {
      const doc = readFileSync(join(process.cwd(), "docs/chatgpt-mcp.md"), "utf8");
      expect(doc).toContain("https://mcp.example.com/chatgpt/mcp");
      const rows = doc
        .split("\n")
        .filter((line) => line.startsWith("| `"))
        .map((line) => line.split("|").map((cell) => cell.trim()));
      expect(rows.map((row) => row[1].replaceAll("`", ""))).toEqual(tools.map((tool) => tool.name));
      for (const [row, tool] of rows.map((cells, index) => [cells, tools[index]] as const)) {
        expect(row[2]).toBe(tool.description);
        expect(row[3]).toBe(String(tool.annotations?.readOnlyHint));
        expect(row[4]).toBe(String(tool.annotations?.destructiveHint));
        expect(row[5]).toBe(String(tool.annotations?.idempotentHint));
        expect(row[6]).toBe(String(tool.annotations?.openWorldHint));
        expect(row[7]?.length).toBeGreaterThan(20);
      }
    });
  });
});

function handleBentoMcpRequest(
  request: Request,
  authenticate?: Parameters<typeof handleInstanceMcpRequest>[2],
) {
  return handleInstanceMcpRequest(request, "https://mcp.example.com", authenticate);
}
it("uses one selected workspace for Brain, stored performance, analytics and draft writes", async () => {
  const { operations, calls } = fakeOperations();
  const handler = chatGptHandler(operations);
  for (const [name, args] of [
    ["get_content_brain", {}],
    ["read_brain_documents", { id: BLOCK }],
    ["list_social_performance", { range: "7d", limit: 2 }],
    ["get_analytics", { range: "7d" }],
    [
      "draft_social_post",
      {
        body: "A script",
        contentKind: "script",
        clientRequestId: "brand-script-1",
        evidence: { brainDocumentIds: [BLOCK] },
      },
    ],
  ] as const) {
    const response = await handler.fetch(
      rpc("https://mcp.example.com/chatgpt/mcp", 10, "tools/call", {
        name,
        arguments: { ...args, workspaceId: PAGE },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result.structuredContent.workspaceId).toBe(PAGE);
  }
  expect(calls.find((call) => call.name === "getMcpContentBrain")?.args[0]).toBe(PAGE);
  for (const call of calls.filter((call) =>
    ["readWorkspaceData", "getAnalyticsWorkspace"].includes(call.name),
  ))
    expect(call.args[0]).toMatchObject({ userId: PAGE });
  expect(calls.find((call) => call.name === "getAnalyticsWorkspace")?.args[1]).toMatchObject({
    includeSite: false,
  });
  expect(calls.find((call) => call.name === "saveSocialPostForUser")?.args).toEqual([
    PAGE,
    expect.objectContaining({
      asDraft: true,
      publishNow: false,
      scheduledAt: null,
      contentKind: "script",
      clientRequestId: "brand-script-1",
      evidence: { brainDocumentIds: [BLOCK], brainSourceIds: [], analyticsPostIds: [] },
    }),
  ]);
});

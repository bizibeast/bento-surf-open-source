import bentoToolsReference from "../../skills/bento/references/tools.md?raw";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";

const mcpMocks = vi.hoisted(() => ({
  from: vi.fn(),
  hasPlanEntitlement: vi.fn(async () => true),
  requirePlanEntitlement: vi.fn(),
  enforceRequestRateLimit: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mcpMocks.from },
}));

vi.mock("./plan.server", async () => ({
  ...(await vi.importActual<typeof import("./plan.server")>("./plan.server")),
  hasPlanEntitlement: mcpMocks.hasPlanEntitlement,
  requirePlanEntitlement: mcpMocks.requirePlanEntitlement,
}));

vi.mock("./request-security.server", async () => ({
  ...(await vi.importActual<typeof import("./request-security.server")>(
    "./request-security.server",
  )),
  enforceRequestRateLimit: mcpMocks.enforceRequestRateLimit,
}));

import * as externalToolServices from "./external-tools.server";
import * as granolaGateway from "./granola-mcp-gateway.server";
import { socialPostInputSchema } from "./social-scheduler";
import { RequestHttpError } from "./request-security.server";
import {
  createBentoMcpServer,
  createBentoAppTools,
  defaultBentoMcpOperations,
  handleBentoMcpRequest,
} from "./mcp.server";

process.env.SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY ||= "test-publishable-key";

const authInfo: AuthInfo = {
  token: "test-bearer-token-that-is-long-enough",
  clientId: "test-client",
  scopes: ["openid", "email", "profile"],
  extra: { userId: "00000000-0000-4000-8000-000000000001" },
};

function request(body: unknown) {
  return new Request("http://localhost:8080/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${authInfo.token}`,
      "content-type": "application/json",
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify(body),
  });
}

const CHATGPT_ORIGINS = [
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://platform.openai.com",
];

function expectChatGptCors(response: Response | null | undefined, origin: string) {
  expect(response?.headers.get("access-control-allow-origin")).toBe(origin);
  expect(response?.headers.get("access-control-allow-methods")).toBe("POST, GET, DELETE, OPTIONS");
  expect(response?.headers.get("access-control-allow-headers")).toBe(
    "authorization, content-type, mcp-session-id, mcp-protocol-version, last-event-id",
  );
  expect(response?.headers.get("access-control-expose-headers")).toBe(
    "mcp-session-id, www-authenticate",
  );
  expect(response?.headers.get("vary")?.toLowerCase()).toContain("origin");
}

function handleBrowserMcpRequest(request: Request, authenticate?: () => Promise<AuthInfo>) {
  return handleBentoMcpRequest(request, "http://localhost:8080", authenticate);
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

function documentedPayWhatYouWantProduct() {
  const section = bentoToolsReference.split("## Pay what you want Store offers")[1];
  return JSON.parse(section.match(/```json\n([\s\S]*?)\n```/)![1]);
}

describe("Bento MCP HTTP surface", () => {
  it("publishes OAuth protected-resource metadata", async () => {
    const previous = process.env.SUPABASE_URL;
    process.env.SUPABASE_URL = "https://example.supabase.co";
    try {
      const response = await handleBentoMcpRequest(
        new Request("http://localhost:8080/.well-known/oauth-protected-resource"),
        "http://localhost:8080",
      );
      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toMatchObject({
        resource: "http://localhost:8080/mcp",
        authorization_servers: ["https://example.supabase.co/auth/v1"],
      });
    } finally {
      process.env.SUPABASE_URL = previous;
    }
  });

  it.each(["/mcp", "/chatgpt/mcp"])(
    "serves suffix metadata matching path-insertion metadata for %s",
    async (catalog) => {
      const origin = "https://mcp.bento.surf";
      const canonical = await handleBentoMcpRequest(
        new Request(`${origin}/.well-known/oauth-protected-resource${catalog}`),
        origin,
      );
      const expected = await canonical!.json();
      expect(expected).toMatchObject({ resource: `${origin}${catalog}` });
      for (const method of ["GET", "HEAD", "OPTIONS"]) {
        const response = await handleBentoMcpRequest(
          new Request(`${origin}${catalog}/.well-known/oauth-protected-resource`, { method }),
          origin,
        );
        expect(response?.status).toBe(200);
        await expect(response?.json()).resolves.toEqual(expected);
      }
    },
  );

  it("leaves the app-host MCP page to the frontend router", async () => {
    const response = await handleBentoMcpRequest(
      new Request("http://localhost:8080/mcp"),
      "https://app.example.com",
    );
    expect(response).toBeNull();
  });

  it("challenges unauthenticated MCP requests", async () => {
    const response = await handleBentoMcpRequest(
      request({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      "http://localhost:8080",
      async () => {
        throw new (await import("./request-security.server")).RequestHttpError(401, "Unauthorized");
      },
    );
    expect(response?.status).toBe(401);
    expect(response?.headers.get("www-authenticate")).toContain(
      "/.well-known/oauth-protected-resource",
    );
  });
  it("returns 401 invalid_token when the bearer is not a JWT", async () => {
    // Real getClaims throws Error "Invalid UTF-8 sequence" for this token.
    // AuthError is returned as { error }; this one is not an AuthError and used to crash the worker.
    const response = await handleBrowserMcpRequest(
      new Request("http://localhost:8080/mcp", {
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
    expect(response?.status).toBe(401);
    const header = response?.headers.get("www-authenticate") ?? "";
    expect(header).toContain('error="invalid_token"');
    expect(header).toContain('error_description="Authorization required"');
    expect(header).toContain(
      'resource_metadata="http://localhost:8080/.well-known/oauth-protected-resource"',
    );
    await expect(response?.json()).resolves.toMatchObject({ error: "unauthorized" });
  });

  it("turns unexpected MCP failures into JSON-RPC or HTTP errors", async () => {
    mcpMocks.enforceRequestRateLimit.mockRejectedValueOnce(new Error("limiter down"));
    const rpc = await handleBrowserMcpRequest(
      request({ jsonrpc: "2.0", id: 7, method: "tools/list", params: {} }),
      async () => authInfo,
    );
    expect(rpc?.status).toBe(500);
    expect(await payload(rpc!)).toMatchObject({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32603, message: "Internal error" },
    });

    const plain = await handleBrowserMcpRequest(
      new Request("http://localhost:8080/mcp", { method: "POST", body: "not-json" }),
      async () => {
        throw new Error("supabase down");
      },
    );
    expect(plain?.status).toBe(500);
    await expect(plain?.json()).resolves.toEqual({ error: "internal_error" });
  });

  it("rejects other browser origins before the token is checked", async () => {
    const authenticate = vi.fn(async () => authInfo);
    for (const origin of ["https://evil.example", "https://chatgpt.com.evil.example", "null"]) {
      const response = await handleBrowserMcpRequest(
        new Request("http://localhost:8080/mcp", {
          method: "POST",
          headers: {
            origin,
            authorization: `Bearer ${authInfo.token}`,
            "content-type": "application/json",
          },
          body: "{}",
        }),
        authenticate,
      );
      expect(response?.status).toBe(403);
      await expect(response?.json()).resolves.toEqual({ error: "Invalid origin" });
      expect(response?.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(authenticate).not.toHaveBeenCalled();
    const preflight = await handleBrowserMcpRequest(
      new Request("http://localhost:8080/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
      }),
    );
    expect(preflight?.status).toBe(403);
    expect(preflight?.headers.get("access-control-allow-origin")).toBeNull();
  });

  it.each(CHATGPT_ORIGINS)(
    "lets %s reach authentication and exposes the 401 challenge",
    async (origin) => {
      const authenticate = vi.fn(async () => {
        throw new RequestHttpError(401, "Unauthorized");
      });
      const response = await handleBrowserMcpRequest(
        new Request("http://localhost:8080/mcp", {
          method: "POST",
          headers: {
            origin,
            authorization: "Bearer not-a-real-token-value",
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: "{}",
        }),
        authenticate,
      );
      expect(authenticate).toHaveBeenCalledOnce();
      expect(response?.status).toBe(401);
      expect(response?.headers.get("www-authenticate")).toContain(
        "/.well-known/oauth-protected-resource",
      );
      expectChatGptCors(response, origin);
    },
  );

  it.each(CHATGPT_ORIGINS)("answers the %s preflight with CORS", async (origin) => {
    const response = await handleBrowserMcpRequest(
      new Request("http://localhost:8080/mcp", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers":
            "authorization, content-type, mcp-session-id, mcp-protocol-version",
        },
      }),
    );
    expect(response?.status).toBe(204);
    expect(response?.headers.get("allow")).toBe("POST, GET, DELETE, OPTIONS");
    expectChatGptCors(response, origin);
  });

  it("keeps a same-origin and origin-less MCP call on the existing path", async () => {
    const authenticate = vi.fn(async () => {
      throw new RequestHttpError(401, "Unauthorized");
    });
    const sameOrigin = await handleBrowserMcpRequest(
      new Request("http://localhost:8080/mcp", {
        method: "POST",
        headers: { origin: "http://localhost:8080", "content-type": "application/json" },
        body: "{}",
      }),
      authenticate,
    );
    expect(sameOrigin?.status).toBe(401);
    expect(sameOrigin?.headers.get("access-control-allow-origin")).toBeNull();
    const browserless = await handleBrowserMcpRequest(
      new Request("http://localhost:8080/mcp", { method: "OPTIONS" }),
    );
    expect(browserless?.status).toBe(204);
    expect(browserless?.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("sends CORS on MCP discovery metadata for ChatGPT origins only", async () => {
    const paths = [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/mcp/.well-known/oauth-protected-resource",
      "/chatgpt/mcp/.well-known/oauth-protected-resource",
    ];
    for (const path of paths) {
      const allowed = await handleBrowserMcpRequest(
        new Request(`http://localhost:8080${path}`, {
          headers: { origin: "https://platform.openai.com" },
        }),
      );
      expect(allowed?.status).toBe(200);
      expectChatGptCors(allowed, "https://platform.openai.com");
      const blocked = await handleBrowserMcpRequest(
        new Request(`http://localhost:8080${path}`, {
          headers: { origin: "https://evil.example" },
        }),
      );
      expect(blocked?.status).toBe(200);
      expect(blocked?.headers.get("access-control-allow-origin")).toBeNull();
      expect(blocked?.headers.get("vary")?.toLowerCase()).toContain("origin");
    }
  });

  it("adds CORS to an authenticated MCP response for an allowed origin", async () => {
    const response = await handleBrowserMcpRequest(
      new Request("http://localhost:8080/mcp", {
        method: "POST",
        headers: {
          origin: "https://chatgpt.com",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${authInfo.token}`,
          "content-type": "application/json",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
      async () => authInfo,
    );
    expect(response?.status).toBe(200);
    expectChatGptCors(response, "https://chatgpt.com");
    const body = await payload(response!);
    expect(body.result.tools.length).toBeGreaterThan(0);
  });
});

const readOnlyAnnotations = {
  readOnlyHint: true,
  openWorldHint: false,
  destructiveHint: false,
  idempotentHint: true,
};

/** Pins the hints OpenAI reads from tools/list. Idempotence is explicit. */
const bentoMcpToolAnnotations = {
  get_publishing_permissions: readOnlyAnnotations,

  ...Object.fromEntries(
    [
      "get_creative_workflow",
      "get_bento_tool_guide",
      "get_creative_studio",
      "get_creative_project",
      "get_creative_render_manifest",
      "get_creative_planner",
    ].map((name) => [name, readOnlyAnnotations]),
  ),
  ...Object.fromEntries(
    [
      "save_creative_project",
      "save_creative_style",
      "render_creative_images",
      "attach_creative_outputs",
      "save_creative_idea",
    ].map((name) => [
      name,
      { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false },
    ]),
  ),
  delete_creative_project: {
    readOnlyHint: false,
    destructiveHint: true,
    openWorldHint: false,
    idempotentHint: false,
  },

  list_free_tools: { ...readOnlyAnnotations, idempotentHint: true },
  get_public_post_stats: { ...readOnlyAnnotations, openWorldHint: true },
  run_free_text_tool: { ...readOnlyAnnotations, idempotentHint: true },
  run_free_ai_tool: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  run_free_media_tool: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  run_free_image_tool: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  transcribe_free_audio: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  list_external_tool_connections: readOnlyAnnotations,
  get_github_mcp_account: { ...readOnlyAnnotations, openWorldHint: true },
  get_github_mcp_pull_request: { ...readOnlyAnnotations, openWorldHint: true },
  list_granola_mcp_connections: readOnlyAnnotations,
  list_granola_mcp_folders: { ...readOnlyAnnotations, openWorldHint: true },
  get_content_studio_projects: readOnlyAnnotations,
  get_content_studio_render: readOnlyAnnotations,
  get_creator_intelligence: readOnlyAnnotations,
  save_content_studio_project: {
    readOnlyHint: false,
    destructiveHint: true,
    openWorldHint: false,
    idempotentHint: false,
  },
  get_bento_overview: readOnlyAnnotations,
  list_workspaces: readOnlyAnnotations,
  read_workspace_data: readOnlyAnnotations,
  read_brain_documents: readOnlyAnnotations,
  list_social_performance: readOnlyAnnotations,
  draft_social_post: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  get_content_brain: readOnlyAnnotations,
  list_benny_skills: readOnlyAnnotations,
  get_benny_skill: readOnlyAnnotations,
  manage_content_brain: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_content_media: readOnlyAnnotations,
  manage_content_media: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_content_routines: readOnlyAnnotations,
  manage_content_routine: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_content_agent: readOnlyAnnotations,
  get_content_discover: readOnlyAnnotations,
  manage_content_discover: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  list_social_accounts: readOnlyAnnotations,
  get_instagram_audio_catalog: { ...readOnlyAnnotations, openWorldHint: true },
  upload_media: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: false,
    idempotentHint: false,
  },
  begin_media_upload: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: false,
    idempotentHint: false,
  },
  list_uploaded_media: readOnlyAnnotations,
  list_social_posts: readOnlyAnnotations,
  get_social_post: readOnlyAnnotations,
  search_stock_photos: {
    readOnlyHint: true,
    openWorldHint: true,
    destructiveHint: false,
    idempotentHint: true,
  },
  resolve_post_media: readOnlyAnnotations,
  create_social_post: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  list_auto_dm_automations: readOnlyAnnotations,
  get_instagram_dm_hourly_limit: readOnlyAnnotations,
  set_instagram_dm_hourly_limit: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: true,
  },
  get_auto_dm_delay: readOnlyAnnotations,
  set_auto_dm_delay: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: true,
  },
  save_auto_dm_automation: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  },
  set_auto_dm_enabled: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: false,
    idempotentHint: true,
  },
  delete_auto_dm_automation: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  },
  list_pages: readOnlyAnnotations,
  get_reel_production: readOnlyAnnotations,
  revise_content_studio_copy: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  list_products: readOnlyAnnotations,
  list_bookings: readOnlyAnnotations,
  get_priority_dm_conversations: readOnlyAnnotations,
  send_priority_dm_message: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: false,
    idempotentHint: false,
  },
  set_priority_dm_closed: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: false,
    idempotentHint: true,
  },
  get_scheduler_workspace: readOnlyAnnotations,
  manage_scheduler: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  },
  manage_page: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  manage_block: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_store_workspace: readOnlyAnnotations,
  manage_newsletter: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  manage_product: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  manage_discount_code: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  },
  manage_order_bump: {
    readOnlyHint: false,
    openWorldHint: false,
    destructiveHint: true,
    idempotentHint: false,
  },
  manage_audience: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_calendar_workspace: readOnlyAnnotations,
  manage_calendar: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_community_workspace: readOnlyAnnotations,
  manage_community: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_profile_workspace: {
    ...readOnlyAnnotations,
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
  },
  update_profile: {
    readOnlyHint: false,
    openWorldHint: true,
    destructiveHint: true,
    idempotentHint: false,
  },
  get_analytics_workspace: readOnlyAnnotations,
  get_integration_workspace: readOnlyAnnotations,
};

describe("Bento MCP tools", () => {
  it("checks standing permission in the selected workspace on every publish and stops after revocation", async () => {
    const brandId = "00000000-0000-4000-8000-000000000099";
    let mode: "ask" | "always_allow" = "always_allow";
    const read = vi.fn(async (workspaceId: string) => ({
      workspaceId,
      mode,
      scheduleWithoutConfirmation: mode === "always_allow",
      publishWithoutConfirmation: mode === "always_allow",
      updatedAt: null,
      scope: "social_posts",
      clientApprovalRequired: "Client settings apply.",
    }));
    const save = vi.fn(async () => ({ id: "post" }));
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
        ...defaultBentoMcpOperations,
        resolveMcpWorkspaceId: vi.fn(async (_owner, requested) => requested ?? brandId),
        getMcpPublishingPermissions: read,
        saveSocialPostForUser: save,
      }),
    );
    const call = async () =>
      payload(
        await handler.fetch(
          request({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "create_social_post",
              arguments: {
                workspaceId: brandId,
                body: "Approved ongoing content",
                connectionIds: [],
                mode: "publish_now",
                authorization: "standing_permission",
              },
            },
          }),
          { authInfo },
        ),
      );
    expect((await call()).result.isError).not.toBe(true);
    expect(read).toHaveBeenLastCalledWith(brandId);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]).toEqual([brandId, expect.objectContaining({ publishNow: true })]);
    mode = "ask";
    expect((await call()).result.isError).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("preserves advanced Auto-DM configuration and rejects unowned partial updates", async () => {
    const automationId = "00000000-0000-4000-8000-000000000020";
    const connectionId = "00000000-0000-4000-8000-000000000010";
    const current = {
      id: automationId,
      user_id: authInfo.extra?.userId,
      connection_id: connectionId,
      name: "Lead magnet",
      trigger_type: "dm_keyword",
      keywords: ["guide"],
      excluded_keywords: ["ignore"],
      match_type: "exact",
      media_scope: "specific",
      media_ids: ["media-1"],
      reply_message: "Here is your guide",
      public_reply_enabled: true,
      public_reply_message: "Check your inbox",
      public_reply_messages: ["Check your inbox"],
      opening_message: "Tap below to continue",
      confirmation_button_label: "Send it",
      email_capture_enabled: true,
      email_prompt_message: "What email should receive it?",
      email_marketing_consent_enabled: true,
      follow_gate_enabled: false,
      follow_prompt_message: "Follow this account, then tap I’ve followed.",
      follow_max_rechecks: 2,
      follow_fail_action: "withhold",
      reply_button_label: "Open guide",
      reply_button_url: "https://example.com/guide",
      enabled: false,
    };
    let update: Record<string, unknown> | undefined;
    const query = (data: unknown) => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq"]) chain[method] = vi.fn(() => chain);
      chain.maybeSingle = vi.fn(async () => ({ data, error: null }));
      return chain;
    };

    mcpMocks.requirePlanEntitlement.mockResolvedValue("creator_plus");
    mcpMocks.enforceRequestRateLimit.mockResolvedValue(undefined);
    mcpMocks.from.mockImplementation((table: string) => {
      if (table === "social_connections") {
        return { select: vi.fn(() => query({ id: connectionId })) };
      }
      if (table === "instagram_dm_automations") {
        return {
          select: vi.fn(() => query(current)),
          update: vi.fn((row: Record<string, unknown>) => {
            update = row;
            return query({ ...current, ...row });
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await defaultBentoMcpOperations.saveAutoDmAutomation(
      authInfo.extra?.userId as string,
      "instagram",
      {
        id: automationId,
        name: "Renamed lead magnet",
      },
    );

    expect(update).toMatchObject({
      name: "Renamed lead magnet",
      excluded_keywords: ["ignore"],
      media_scope: "specific",
      media_ids: ["media-1"],
      public_reply_enabled: true,
      public_reply_message: "Check your inbox",
      public_reply_messages: ["Check your inbox"],
      opening_message: "Tap below to continue",
      confirmation_button_label: "Send it",
      email_capture_enabled: true,
      email_prompt_message: "What email should receive it?",
      email_marketing_consent_enabled: true,
      follow_gate_enabled: false,
      follow_prompt_message: "Follow this account, then tap I’ve followed.",
      follow_max_rechecks: 2,
      follow_fail_action: "withhold",
      reply_button_label: "Open guide",
      reply_button_url: "https://example.com/guide",
      enabled: false,
    });

    mcpMocks.requirePlanEntitlement.mockClear();
    mcpMocks.from.mockImplementation((table: string) => {
      if (table === "instagram_dm_automations") {
        return { select: vi.fn(() => query(null)) };
      }
      throw new Error(`Unexpected table: ${table}`);
    });
    await expect(
      defaultBentoMcpOperations.saveAutoDmAutomation(
        authInfo.extra?.userId as string,
        "instagram",
        { id: "00000000-0000-4000-8000-000000000099", name: "Unowned" },
      ),
    ).rejects.toThrow("The instagram automation could not be loaded.");
    expect(mcpMocks.requirePlanEntitlement).toHaveBeenCalledExactlyOnceWith(
      authInfo.extra?.userId,
      "mcpSocialAutomation",
      "MCP Auto DMs require Creator or Creator Plus.",
    );
  });

  it("advertises the Bento toolset and importable skill", async () => {
    const handler = createMcpHandler(() => createBentoMcpServer(authInfo, "http://localhost:8080"));
    const toolsResponse = await handler.fetch(
      request({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      { authInfo },
    );
    expect(toolsResponse.status, await toolsResponse.clone().text()).toBe(200);
    const toolsPayload = await payload(toolsResponse);
    expect(toolsPayload.result.tools.map((tool: { name: string }) => tool.name)).toEqual(
      expect.arrayContaining([
        "list_free_tools",
        "get_public_post_stats",
        "run_free_text_tool",
        "run_free_ai_tool",
        "run_free_media_tool",
        "run_free_image_tool",
        "transcribe_free_audio",
        "list_workspaces",
        "upload_media",
        "list_uploaded_media",
        "create_social_post",
        "save_auto_dm_automation",
        "manage_page",
        "manage_block",
        "get_store_workspace",
        "manage_product",
        "manage_newsletter",
        "manage_calendar",
        "manage_community",
        "get_profile_workspace",
        "update_profile",
        "get_analytics_workspace",
        "get_integration_workspace",
        "list_products",
        "list_bookings",
        "get_priority_dm_conversations",
        "send_priority_dm_message",
        "set_priority_dm_closed",
        "get_scheduler_workspace",
        "manage_scheduler",
        "get_content_brain",
        "manage_content_brain",
        "get_content_media",
        "manage_content_media",
        "get_content_routines",
        "manage_content_routine",
        "get_content_agent",
        "get_content_discover",
        "manage_content_discover",
      ]),
    );
    const appTools = createBentoAppTools(
      {
        userId: String(authInfo.extra!.userId),
        accessToken: authInfo.token,
        supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
      },
      "https://app.bento.surf",
    );
    expect(
      [...appTools.keys()]
        .filter(
          (name) =>
            ![
              "get_earn_workspace",
              "manage_earn",
              "list_reel_avatars",
              "list_reel_voices",
              "prepare_reel_production",
            ].includes(name),
        )
        .sort(),
    ).toEqual(
      toolsPayload.result.tools
        .map((tool: { name: string }) => tool.name)
        .filter(
          (name: string) =>
            ![
              "upload_media",
              "begin_media_upload",
              "list_workspaces",
              "get_publishing_permissions",
              "list_free_tools",
              "get_public_post_stats",
              "run_free_text_tool",
              "run_free_ai_tool",
              "run_free_media_tool",
              "run_free_image_tool",
              "transcribe_free_audio",
            ].includes(name),
        )
        .sort(),
    );
    expect(appTools.get("create_social_post")?.readOnly).toBe(false);
    expect(appTools.get("list_social_accounts")?.readOnly).toBe(true);
    const storeTool = toolsPayload.result.tools.find(
      (tool: { name: string }) => tool.name === "get_store_workspace",
    );
    const audienceTool = toolsPayload.result.tools.find(
      (tool: { name: string }) => tool.name === "manage_audience",
    );
    const socialPostTool = toolsPayload.result.tools.find(
      (tool: { name: string }) => tool.name === "create_social_post",
    );
    expect(socialPostTool.inputSchema.properties.workspaceId).toMatchObject({ format: "uuid" });
    expect(storeTool.inputSchema.properties.publicationId).toMatchObject({ format: "uuid" });
    expect(JSON.stringify(audienceTool.inputSchema)).toContain("publicationId");
    expect(
      socialPostTool.inputSchema.properties.providerSettings.properties.instagram.properties,
    ).toMatchObject({
      trialReel: { type: "boolean" },
      graduationStrategy: { enum: ["MANUAL", "SS_PERFORMANCE"], default: "MANUAL" },
    });

    const skillsResponse = await handler.fetch(
      request({ jsonrpc: "2.0", id: 2, method: "skills/list", params: {} }),
      { authInfo },
    );
    const skillsPayload = await payload(skillsResponse);
    expect(skillsPayload.result.skills[0]).toMatchObject({
      uri: "skill://bento/bento/SKILL.md",
      frontmatter: { name: "bento" },
    });
    expect(skillsPayload.result.skills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ uri: "skill://bento/creative-studio/SKILL.md" }),
      ]),
    );
    expect(appTools.get("save_creative_project")?.readOnly).toBe(false);
    expect(appTools.get("get_creative_workflow")?.readOnly).toBe(true);
    expect(skillsPayload.result.skills[0].resources[0].digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(skillsPayload.result.skills).toHaveLength(16);
    const workflow = skillsPayload.result.skills.find(
      (skill: { uri: string }) => skill.uri === "skill://bento/benny/trend-discovery/SKILL.md",
    );
    expect(workflow.frontmatter.name).toBe("benny-trend-discovery");
    const resource = await handler.fetch(
      request({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: workflow.uri } }),
      { authInfo },
    );
    expect((await payload(resource)).result.contents[0].text).toContain("get_content_discover");
  });

  it("loads creator-confirmed skill customizations through the scoped MCP tool", async () => {
    const id = "10000000-0000-4000-8000-000000000001";
    const readWorkspaceData = vi
      .fn()
      .mockResolvedValueOnce({
        collection: "brain_items",
        items: [
          {
            id,
            source_ref: "benny:skill:trend-discovery",
            provenance: "creator",
            status: "confirmed",
          },
        ],
      })
      .mockResolvedValueOnce({
        collection: "brain_items",
        items: [{ id, content: "Use my niche and cite every source." }],
      });
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
        ...defaultBentoMcpOperations,
        readWorkspaceData,
      }),
    );
    const response = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "get_benny_skill",
          arguments: { id: "trend-discovery" },
        },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result.structuredContent;
    expect(result.skill).toMatchObject({
      customized: true,
      instructions: "Use my niche and cite every source.",
    });
    expect(readWorkspaceData).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ userId: authInfo.extra!.userId }),
      expect.objectContaining({ collection: "brain_items", id }),
    );
  });

  it("pins titles and explicit hints for every tool, including all optional catalogs", async () => {
    const externalEnabled = vi
      .spyOn(externalToolServices, "externalToolsEnabled")
      .mockReturnValue(true);
    const granolaEnabled = vi.spyOn(granolaGateway, "granolaGatewayEnabled").mockReturnValue(true);
    vi.stubEnv("BENTO_V2_STUDIO_ENABLED", "true");
    vi.stubEnv("BENTO_V2_CREATOR_INTELLIGENCE_ENABLED", "true");
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf"),
    );
    const response = await handler.fetch(
      request({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      { authInfo },
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const body = await payload(response);
    vi.unstubAllEnvs();
    externalEnabled.mockRestore();
    granolaEnabled.mockRestore();
    expect(body.result.tools.length).toBeGreaterThan(0);
    for (const tool of body.result.tools) {
      expect(tool.title?.trim(), tool.name).toBeTruthy();
      expect(tool.annotations?.title, tool.name).toBe(tool.title);
      expect(typeof tool.annotations?.openWorldHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations?.destructiveHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations?.idempotentHint, tool.name).toBe("boolean");
      if (tool.annotations.readOnlyHint) {
        expect(tool.annotations.destructiveHint, tool.name).toBe(false);
        expect(tool.annotations.idempotentHint, tool.name).toBe(true);
      }
    }
    const actual = Object.fromEntries(
      body.result.tools.map((tool: { name: string; annotations?: unknown }) => [
        tool.name,
        Object.fromEntries(
          Object.entries(tool.annotations as Record<string, unknown>).filter(
            ([key]) => key !== "title",
          ),
        ),
      ]),
    );
    expect(actual).toEqual(bentoMcpToolAnnotations);
    const resourcesResponse = await handler.fetch(
      request({ jsonrpc: "2.0", id: 2, method: "resources/list", params: {} }),
      { authInfo },
    );
    expect((await payload(resourcesResponse)).result.resources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "bento-skill", title: "Bento agent skill" }),
        expect.objectContaining({ name: "bento-skill-tools", title: "Bento tool reference" }),
      ]),
    );
  });

  it("exposes complete context to text-only MCP clients without duplicating internal Agent context", async () => {
    const fullText = "Full writing voice. ".repeat(300);
    const readWorkspaceData = vi.fn(async () => ({
      collection: "brain_items" as const,
      items: [{ id: "10000000-0000-4000-8000-000000000001", content: fullText }],
      hasMore: false,
      nextCursor: null,
      readFrom: "stored" as const,
    }));
    const operations = { ...defaultBentoMcpOperations, readWorkspaceData };
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://bento.example", operations),
    );
    const args = { collection: "brain_items", id: "10000000-0000-4000-8000-000000000001" };
    const response = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "read_workspace_data", arguments: args },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
    expect(result.structuredContent.data.items[0].content).toBe(fullText);
    expect(readWorkspaceData).toHaveBeenCalledWith(
      expect.objectContaining({ userId: authInfo.extra!.userId }),
      expect.objectContaining(args),
    );
    const tools = createBentoAppTools(
      {
        userId: String(authInfo.extra!.userId),
        accessToken: authInfo.token,
        supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
      },
      "https://bento.example",
      operations,
    );
    expect(tools.get("read_workspace_data")?.readOnly).toBe(true);
    const internal = await tools.get("read_workspace_data")!.execute(args);
    expect(internal.content).toHaveLength(1);
    expect(internal.structuredContent.data.items[0].content).toBe(fullText);
  });

  it("returns upload media and completion instructions as readable MCP text", async () => {
    const media = {
      key: "users/creator/image/photo.jpg",
      url: "https://bento.surf/cdn/users/creator/image/photo.jpg",
      name: "photo.jpg",
      mimeType: "image/jpeg",
      size: 123,
    };
    const upload = {
      key: "users/creator/video/clip.mp4",
      uploadUrl: "https://mcp.bento.surf/api/mcp/media-upload",
      headers: { Authorization: "Bearer example-upload-ticket" },
      partSize: 8_388_608,
      partCount: 1,
      expiresAt: "2026-11-03T10:00:00.000Z",
      instructions: "PUT one part, then POST the ETag to complete.",
    };
    const operations = {
      ...defaultBentoMcpOperations,
      uploadMedia: vi.fn(async () => media),
      beginMcpMediaUpload: vi.fn(async () => upload),
    } as unknown as typeof defaultBentoMcpOperations;
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", operations),
    );
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await handler.fetch(
        request({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: arguments_ },
        }),
        { authInfo },
      );
      expect(response.status).toBe(200);
      return (await payload(response)).result;
    };

    const uploaded = await call("upload_media", {
      sourceUrl: "https://example.com/photo.jpg",
      fileName: "photo.jpg",
      mimeType: "image/jpeg",
      kind: "image",
    });
    expect(JSON.parse(uploaded.content[1].text)).toEqual({
      workspaceId: authInfo.extra!.userId,
      media,
    });
    expect(JSON.parse(uploaded.content[1].text).media).toEqual(uploaded.structuredContent.media);

    const prepared = await call("begin_media_upload", {
      fileName: "clip.mp4",
      mimeType: "video/mp4",
      kind: "video",
      size: 123,
    });
    expect(JSON.parse(prepared.content[1].text)).toEqual({
      workspaceId: authInfo.extra!.userId,
      upload,
    });
  });

  it("returns the saved post ID as readable MCP text", async () => {
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
        ...defaultBentoMcpOperations,
        saveSocialPostForUser: vi.fn(async () => ({ id: "saved-post-id", status: "scheduled" })),
      }),
    );
    const response = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "create_social_post",
          arguments: {
            body: "A scheduled post",
            connectionIds: ["00000000-0000-4000-8000-000000000010"],
            mode: "schedule",
            scheduledAt: "2026-11-04T12:00:00+00:00",
          },
        },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(JSON.parse(result.content[1].text).post).toEqual({
      id: "saved-post-id",
      status: "scheduled",
    });
  });

  it("advertises the explicit YouTube Shorts format to MCP clients", async () => {
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf"),
    );
    const response = await handler.fetch(
      request({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      { authInfo },
    );
    const tools = (await payload(response)).result.tools;
    const create = tools.find((tool: { name: string }) => tool.name === "create_social_post");
    expect(
      create.inputSchema.properties.providerSettings.properties.youtube.properties,
    ).toMatchObject({
      youtubeFormat: { enum: ["short", "video"] },
    });
  });

  it("recovers existing uploaded post media from the selected workspace", async () => {
    const brandId = "00000000-0000-4000-8000-000000000002";
    const list = vi.fn(async () => ({
      objects: [
        {
          key: `users/${brandId}/image/first.jpg`,
          size: 123,
          httpMetadata: { contentType: "image/jpeg" },
          customMetadata: { originalFilename: "first.jpg" },
        },
        {
          key: `users/${brandId}/video/second.mp4`,
          size: 456,
          httpMetadata: { contentType: "video/mp4" },
          customMetadata: { originalFilename: "second.mp4" },
        },
        {
          key: `users/${brandId}/avatar/profile.jpg`,
          size: 25,
          httpMetadata: { contentType: "image/jpeg" },
          customMetadata: {},
        },
      ],
      truncated: true,
      cursor: "next-r2-page",
    }));
    const previousEnv = globalThis.__env__;
    const previousAppUrl = process.env.VITE_APP_URL;
    globalThis.__env__ = { MEDIA_BUCKET: { list } } as unknown as Env;
    process.env.VITE_APP_URL = "https://app.bento.surf";
    try {
      const handler = createMcpHandler(() =>
        createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
          ...defaultBentoMcpOperations,
          resolveMcpWorkspaceId: vi.fn(async (_owner, requested) => requested ?? brandId),
        }),
      );
      const response = await handler.fetch(
        request({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "list_uploaded_media",
            arguments: { workspaceId: brandId, cursor: "previous-r2-page", limit: 3 },
          },
        }),
        { authInfo },
      );
      const result = (await payload(response)).result;
      expect(result.isError).not.toBe(true);
      expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
      expect(result.structuredContent).toEqual({
        workspaceId: brandId,
        media: [
          {
            key: `users/${brandId}/image/first.jpg`,
            url: `https://app.bento.surf/cdn/users/${brandId}/image/first.jpg`,
            name: "first.jpg",
            mimeType: "image/jpeg",
            size: 123,
          },
          {
            key: `users/${brandId}/video/second.mp4`,
            url: `https://app.bento.surf/cdn/users/${brandId}/video/second.mp4`,
            name: "second.mp4",
            mimeType: "video/mp4",
            size: 456,
          },
        ],
        nextCursor: "next-r2-page",
      });
      expect(list).toHaveBeenCalledWith({
        prefix: `users/${brandId}/`,
        limit: 3,
        cursor: "previous-r2-page",
        include: ["httpMetadata", "customMetadata"],
      });
    } finally {
      globalThis.__env__ = previousEnv;
      if (previousAppUrl === undefined) Reflect.deleteProperty(process.env, "VITE_APP_URL");
      else process.env.VITE_APP_URL = previousAppUrl;
    }
  });

  it("routes Content reads and edits through the authorized creator ID", async () => {
    const getMcpContentBrain = vi.fn(async () => ({
      profile: {
        goal: "consistent_publishing" as const,
        nicheKeywords: [],
        language: "en",
        region: "global",
        timezone: "UTC",
        platformFrequencies: {},
      },
      items: [],
      sources: [],
      indexing: null,
      humanSummary: "",
      dataAccess: {
        tool: "read_workspace_data",
        collections: ["brain_items", "brain_sources"],
        hasMoreItems: false,
        fullText: "Read by id",
      },
    }));
    const getMcpContentRoutines = vi.fn(async () => ({
      routines: [],
      activity: [],
      dataAccess: {
        tool: "read_workspace_data",
        collections: ["routines", "routine_runs"],
        recentActivityLimit: 30,
      },
    }));
    const manageMcpContentBrain = vi.fn(async () => ({ id: "brain-1" }));
    const manageMcpContentMedia = vi.fn(async () => ({ id: "media-1" }));
    const manageMcpContentRoutine = vi.fn(async () => ({ id: "routine-1", nextRunAt: null }));
    const manageMcpContentDiscover = vi.fn(async () => ({ id: "recommendation-1", saved: true }));
    const operations = {
      ...defaultBentoMcpOperations,
      getMcpContentBrain,
      getMcpContentRoutines,
      manageMcpContentBrain,
      manageMcpContentMedia,
      manageMcpContentRoutine,
      manageMcpContentDiscover,
    };
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://app.example.com", operations),
    );
    const calls = [
      { name: "get_content_brain", arguments: {} },
      { name: "get_content_routines", arguments: {} },
      {
        name: "manage_content_brain",
        arguments: {
          action: "lock_item",
          id: "00000000-0000-4000-8000-000000000010",
          locked: true,
        },
      },
      { name: "manage_content_media", arguments: { action: "set_hero", id: null, slot: 1 } },
      {
        name: "manage_content_routine",
        arguments: { action: "pause", id: "00000000-0000-4000-8000-000000000011", paused: true },
      },
      {
        name: "manage_content_discover",
        arguments: { action: "save_item", id: "00000000-0000-4000-8000-000000000012" },
      },
    ];
    for (const [index, call] of calls.entries()) {
      const response = await handler.fetch(
        request({ jsonrpc: "2.0", id: index + 1, method: "tools/call", params: call }),
        { authInfo },
      );
      expect(response.status).toBe(200);
      expect((await payload(response)).result.isError).not.toBe(true);
    }
    for (const operation of [
      getMcpContentBrain,
      getMcpContentRoutines,
      manageMcpContentBrain,
      manageMcpContentMedia,
      manageMcpContentRoutine,
      manageMcpContentDiscover,
    ]) {
      expect(operation).toHaveBeenCalledWith(
        authInfo.extra?.userId,
        ...(operation === getMcpContentBrain || operation === getMcpContentRoutines
          ? []
          : [expect.any(Object)]),
      );
    }
  });

  it("uses the verified workspace for Discover reads, pagination and bookmarks", async () => {
    const ownerId = String(authInfo.extra!.userId);
    const workspaceId = "00000000-0000-4000-8000-000000000002";
    const foreignId = "00000000-0000-4000-8000-000000000003";
    const recommendationId = "00000000-0000-4000-8000-000000000012";
    const getMcpContentDiscover = vi.fn(async () => ({
      creator: { author: "Ada", authorUrl: null, authorAvatarUrl: null },
      recommendation: {
        id: recommendationId,
        title: "Stored source",
        summary: "",
        sourceUrl: null,
        sourcePublishedAt: null,
        sourceRetrievedAt: null,
      },
    }));
    const readWorkspaceData = vi.fn(async () => ({
      collection: "discover_items" as const,
      items: [],
      hasMore: false,
      nextCursor: null,
      readFrom: "stored" as const,
    }));
    const manageMcpContentDiscover = vi.fn(async () => ({ id: recommendationId, saved: true }));
    const resolveMcpWorkspaceId = vi.fn(async (owner: string, requested?: string) => {
      expect(owner).toBe(ownerId);
      if (requested && requested !== workspaceId) throw new Error("Workspace is unavailable.");
      return requested ?? owner;
    });
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
        ...defaultBentoMcpOperations,
        resolveMcpWorkspaceId,
        getMcpContentDiscover,
        readWorkspaceData,
        manageMcpContentDiscover,
      }),
    );
    async function call(name: string, args: Record<string, unknown>, id: number) {
      const response = await handler.fetch(
        request({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
        { authInfo },
      );
      return (await payload(response)).result;
    }

    const overview = await call("get_content_discover", { workspaceId }, 1);
    expect(overview.isError).not.toBe(true);
    expect(getMcpContentDiscover).toHaveBeenCalledWith(workspaceId, undefined);

    const page = await call(
      "read_workspace_data",
      { collection: "discover_items", cursor: recommendationId, savedOnly: true, workspaceId },
      2,
    );
    expect(page.isError).not.toBe(true);
    expect(readWorkspaceData).toHaveBeenCalledWith(
      expect.objectContaining({ userId: workspaceId }),
      expect.objectContaining({ cursor: recommendationId, savedOnly: true, workspaceId }),
    );

    const save = await call(
      "manage_content_discover",
      { action: "save_item", id: recommendationId, workspaceId },
      3,
    );
    expect(save.isError).not.toBe(true);
    expect(manageMcpContentDiscover).toHaveBeenCalledWith(workspaceId, {
      action: "save_item",
      id: recommendationId,
    });

    const denied = await call("get_content_discover", { workspaceId: foreignId }, 4);
    expect(denied.isError).toBe(true);
    expect(getMcpContentDiscover).toHaveBeenCalledTimes(1);
  });

  it("passes draft and immediate-publish actions through the real scheduler schema without a schedule time", async () => {
    const save = vi.fn(async (_userId: string, input: unknown) => ({
      id: "saved",
      input: socialPostInputSchema.parse(input),
    }));
    const tools = createBentoAppTools(
      {
        userId: String(authInfo.extra!.userId),
        accessToken: authInfo.token,
        supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
      },
      "https://app.bento.surf",
      { ...defaultBentoMcpOperations, saveSocialPostForUser: save },
    );
    for (const mode of ["draft", "publish_now"]) {
      await tools.get("create_social_post")!.execute({
        body: "Review this post",
        mode,
        connectionIds: mode === "draft" ? [] : ["00000000-0000-4000-8000-000000000001"],
      });
    }
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenNthCalledWith(
      1,
      authInfo.extra!.userId,
      expect.objectContaining({ scheduledAt: null, asDraft: true, publishNow: false }),
    );
    expect(save).toHaveBeenNthCalledWith(
      2,
      authInfo.extra!.userId,
      expect.objectContaining({ scheduledAt: null, asDraft: false, publishNow: true }),
    );
  });

  it("passes ordered TikTok carousel media and privacy through the MCP scheduler tool", async () => {
    const save = vi.fn(async (_userId: string, input: unknown) => ({
      id: "saved",
      input: socialPostInputSchema.parse(input),
    }));
    const tools = createBentoAppTools(
      {
        userId: String(authInfo.extra!.userId),
        accessToken: authInfo.token,
        supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
      },
      "https://app.bento.surf",
      { ...defaultBentoMcpOperations, saveSocialPostForUser: save },
    );
    const media = [1, 2].map((index) => ({
      key: `users/${authInfo.extra!.userId}/image/carousel-${index}.jpg`,
      url: `https://app.bento.surf/cdn/carousel-${index}.jpg`,
      name: `carousel-${index}.jpg`,
      mimeType: "image/jpeg",
      size: 1024,
    }));
    await tools.get("create_social_post")!.execute({
      body: "A photo carousel",
      mode: "schedule",
      scheduledAt: "2099-10-22T18:00:00Z",
      connectionIds: ["00000000-0000-4000-8000-000000000001"],
      media,
      providerSettings: { tiktok: { privacyLevel: "SELF_ONLY", autoAddMusic: true } },
    });
    expect(save).toHaveBeenCalledWith(
      authInfo.extra!.userId,
      expect.objectContaining({
        media,
        providerSettings: { tiktok: { privacyLevel: "SELF_ONLY", autoAddMusic: true } },
        asDraft: false,
        publishNow: false,
      }),
    );
  });

  it("keeps the in-app Agent inside its selected browser workspace", async () => {
    const ownerId = String(authInfo.extra!.userId);
    const brandId = "00000000-0000-4000-8000-000000000002";
    const resolveMcpWorkspaceId = vi.fn(
      async (_authUserId: string, workspaceId?: string) => workspaceId ?? ownerId,
    );
    const listSocialAccounts = vi.fn(async () => []);
    const saveSocialPostForUser = vi.fn(async () => ({ id: "post-1" }));
    const tools = createBentoAppTools(
      {
        userId: ownerId,
        accessToken: authInfo.token,
        supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
      },
      "https://app.bento.surf",
      {
        ...defaultBentoMcpOperations,
        resolveMcpWorkspaceId,
        listSocialAccounts,
        saveSocialPostForUser,
      },
    );

    expect(tools.has("list_workspaces")).toBe(false);
    await expect(
      tools.get("list_social_accounts")!.execute({ workspaceId: brandId }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await tools.get("create_social_post")!.execute({
      body: "A Bento Surf update",
      connectionIds: ["00000000-0000-4000-8000-000000000010"],
      mode: "schedule",
      scheduledAt: "2026-11-01T12:00:00+00:00",
    });
    await tools.get("list_social_accounts")!.execute({});

    expect(resolveMcpWorkspaceId).not.toHaveBeenCalled();
    expect(saveSocialPostForUser).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ asDraft: false, publishNow: false }),
    );
    expect(listSocialAccounts).toHaveBeenCalledExactlyOnceWith(ownerId, undefined);
  });

  it("routes remote MCP social tools to an explicitly selected workspace", async () => {
    const ownerId = String(authInfo.extra!.userId);
    const brandId = "00000000-0000-4000-8000-000000000002";
    const resolveMcpWorkspaceId = vi.fn(
      async (_authUserId: string, workspaceId?: string) => workspaceId ?? ownerId,
    );
    const listSocialAccounts = vi.fn(async () => []);
    const saveSocialPostForUser = vi.fn(async () => ({ id: "post-1" }));
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
        ...defaultBentoMcpOperations,
        resolveMcpWorkspaceId,
        listSocialAccounts,
        saveSocialPostForUser,
      }),
    );
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await handler.fetch(
        request({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: arguments_ },
        }),
        { authInfo },
      );
      return payload(response);
    };

    const accounts = await call("list_social_accounts", { workspaceId: brandId });
    const scheduled = await call("create_social_post", {
      workspaceId: brandId,
      body: "Bento Surf update",
      connectionIds: ["00000000-0000-4000-8000-000000000010"],
      mode: "schedule",
      scheduledAt: "2026-11-01T12:00:00+00:00",
    });

    expect(accounts.result.structuredContent.workspaceId).toBe(brandId);
    expect(scheduled.result.isError).not.toBe(true);
    expect(scheduled.result.structuredContent.workspaceId).toBe(brandId);
    expect(resolveMcpWorkspaceId).toHaveBeenCalledWith(ownerId, brandId);
    expect(listSocialAccounts).toHaveBeenCalledWith(brandId, undefined);
    expect(saveSocialPostForUser).toHaveBeenCalledWith(
      brandId,
      expect.objectContaining({ asDraft: false, publishNow: false }),
    );
  });

  it("maps publish-now and Auto-DM tool calls to the Bento operations", async () => {
    const saveSocialPostForUser = vi.fn(async (_userId: string, input: unknown) => ({
      id: "post-1",
      input,
    }));
    const saveAutoDmAutomation = vi.fn(
      async (_userId: string, platform: "instagram" | "facebook" | "twitter", input: unknown) => ({
        id: "automation-1",
        platform,
        input,
      }),
    );
    const operations = {
      ...defaultBentoMcpOperations,
      saveSocialPostForUser,
      saveAutoDmAutomation,
    };
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "http://localhost:8080", operations),
    );

    const postResponse = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "create_social_post",
          arguments: {
            body: "Launch day",
            connectionIds: ["00000000-0000-4000-8000-000000000010"],
            providerSettings: {
              instagram: { trialReel: true, graduationStrategy: "MANUAL" },
            },
            mode: "publish_now",
          },
        },
      }),
      { authInfo },
    );
    expect(postResponse.status).toBe(200);
    expect((await payload(postResponse)).result.isError).not.toBe(true);
    expect(saveSocialPostForUser).toHaveBeenCalledWith(
      authInfo.extra?.userId,
      expect.objectContaining({
        asDraft: false,
        publishNow: true,
        providerSettings: {
          instagram: { trialReel: true, graduationStrategy: "MANUAL" },
        },
      }),
    );

    const automationResponse = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "save_auto_dm_automation",
          arguments: {
            platform: "instagram",
            connectionId: "00000000-0000-4000-8000-000000000010",
            name: "Lead magnet",
            triggerType: "dm_keyword",
            keywords: ["guide"],
            replyMessage: "Here is your guide",
          },
        },
      }),
      { authInfo },
    );
    expect(automationResponse.status).toBe(200);
    expect((await payload(automationResponse)).result.isError).not.toBe(true);
    expect(saveAutoDmAutomation).toHaveBeenCalledWith(
      authInfo.extra?.userId,
      "instagram",
      expect.objectContaining({ name: "Lead magnet", keywords: ["guide"] }),
    );
  });

  it("maps creator workspace mutations to the matching operations", async () => {
    const getPriorityDmConversations = vi.fn(async () => [{ id: "request-1", status: "unread" }]);
    const sendPriorityDmMessage = vi.fn(async () => ({ id: "message-1" }));
    const setPriorityDmClosed = vi.fn(async () => ({ id: "request-1", closed: true }));
    const getSchedulerWorkspace = vi.fn(async () => ({
      accounts: [],
      posts: [],
      postingSchedule: null,
      pagination: { limit: 100, hasMore: false, nextCursor: null },
      provenance: {
        source: "stored_scheduler",
        observedAt: "2026-10-22T00:00:00Z",
        dateSemantics: "",
        targets: "",
        metrics: "",
      },
    }));
    const manageScheduler = vi.fn(async () => ({
      accounts: [],
      posts: [],
      postingSchedule: null,
      pagination: { limit: 100, hasMore: false, nextCursor: null },
      provenance: {
        source: "stored_scheduler",
        observedAt: "2026-10-22T00:00:00Z",
        dateSemantics: "",
        targets: "",
        metrics: "",
      },
    }));
    const mcpOperations = {
      ...defaultBentoMcpOperations,
      getPriorityDmConversations,
      sendPriorityDmMessage,
      setPriorityDmClosed,
      getSchedulerWorkspace,
      manageScheduler,
    };
    const mcpHandler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "http://localhost:8080", mcpOperations),
    );

    for (const call of [
      { name: "get_priority_dm_conversations", arguments: { filter: "open", limit: 25 } },
      {
        name: "send_priority_dm_message",
        arguments: {
          requestId: "00000000-0000-4000-8000-000000000040",
          body: "Thanks for reaching out.",
        },
      },
      {
        name: "set_priority_dm_closed",
        arguments: {
          requestId: "00000000-0000-4000-8000-000000000040",
          closed: true,
        },
      },
      { name: "get_scheduler_workspace", arguments: {} },
      {
        name: "manage_scheduler",
        arguments: {
          action: "cancel_post",
          id: "00000000-0000-4000-8000-000000000050",
        },
      },
    ]) {
      const response = await mcpHandler.fetch(
        request({ jsonrpc: "2.0", id: call.name, method: "tools/call", params: call }),
        { authInfo },
      );
      expect(response.status).toBe(200);
      expect((await payload(response)).result.isError).not.toBe(true);
    }

    expect(getPriorityDmConversations).toHaveBeenCalledWith(authInfo.extra?.userId, "open", 25);
    expect(sendPriorityDmMessage).toHaveBeenCalledWith(
      authInfo.extra?.userId,
      expect.objectContaining({ body: "Thanks for reaching out." }),
    );
    expect(setPriorityDmClosed).toHaveBeenCalledWith(
      authInfo.extra?.userId,
      expect.objectContaining({ closed: true }),
    );
    expect(manageScheduler).toHaveBeenCalledWith(
      authInfo.extra?.userId,
      expect.objectContaining({ action: "cancel_post" }),
    );

    const mutatePage = vi.fn(async () => ({
      id: "page-1",
      user_id: authInfo.extra?.userId as string,
      name: "Resources",
      slug: "resources",
      position: 1,
      system: null,
      visibility_source: "auto",
      is_visible: true,
      url: null,
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    }));
    const mutateProduct = vi.fn(async () => ({
      product: { id: "product-1", title: "Creator guide" },
      block: { id: "block-1" },
    }));
    const mutateCalendar = vi.fn(async () => ({ calendar_page_enabled: true }));
    const operations = {
      ...defaultBentoMcpOperations,
      mutatePage,
      mutateProduct,
      mutateCalendar,
    };
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "http://localhost:8080", operations),
    );

    for (const call of [
      {
        name: "manage_page",
        arguments: { action: "create", name: "Resources" },
      },
      {
        name: "manage_product",
        arguments: {
          action: "create",
          addToBento: true,
          product: {
            kind: "digital_product",
            title: "Creator guide",
            pricing_type: "one_time",
            price_amount: 1900,
            currency: "usd",
            cta_label: "Get the guide",
            settings: {},
            noindex: false,
          },
        },
      },
      {
        name: "manage_calendar",
        arguments: { action: "set_public_page", enabled: true },
      },
    ]) {
      const response = await handler.fetch(
        request({
          jsonrpc: "2.0",
          id: call.name,
          method: "tools/call",
          params: call,
        }),
        { authInfo },
      );
      expect(response.status).toBe(200);
      expect((await payload(response)).result.isError).not.toBe(true);
    }

    expect(mutatePage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: authInfo.extra?.userId }),
      expect.objectContaining({ action: "create", name: "Resources" }),
    );
    expect(mutateProduct).toHaveBeenCalledWith(
      expect.objectContaining({ userId: authInfo.extra?.userId }),
      expect.objectContaining({
        action: "create",
        addToBento: true,
        product: expect.objectContaining({ noindex: false }),
      }),
    );
    expect(mutateCalendar).toHaveBeenCalledWith(
      expect.objectContaining({ userId: authInfo.extra?.userId }),
      { action: "set_public_page", enabled: true },
    );
  });
});

it("imports the selected free photo only at execution and schedules all tailored destinations together", async () => {
  const media = {
    key: "users/owner/stock.jpg",
    url: "https://example.com/stock.jpg",
    mimeType: "image/jpeg",
    name: "Stock photo",
    size: 1024,
  };
  const importPhoto = vi
    .fn()
    .mockResolvedValue({ media, credit: { name: "Sam", url: "https://pixabay.com/photos/42" } });
  const save = vi.fn(async (_userId: string, input: unknown) => ({
    id: "saved",
    input: socialPostInputSchema.parse(input),
  }));
  const tools = createBentoAppTools(
    {
      userId: String(authInfo.extra!.userId),
      accessToken: authInfo.token,
      supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
    },
    "https://app.bento.surf",
    {
      ...defaultBentoMcpOperations,
      importPostStockPhoto: importPhoto,
      saveSocialPostForUser: save,
    },
  );
  const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  await tools.get("create_social_post")!.execute({
    body: "Shared",
    mode: "schedule",
    scheduledAt: "2099-10-22T18:00:00Z",
    timezone: "Asia/Kolkata",
    connectionIds: ids,
    connectionOverrides: {
      [ids[0]]: { bodyOverride: "LinkedIn version" },
      [ids[1]]: { bodyOverride: "X version" },
    },
    stockPhoto: { id: 42, provider: "pixabay" },
  });
  expect(importPhoto).toHaveBeenCalledWith(authInfo.extra!.userId, 42, "pixabay");
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][1]).toMatchObject({
    media: [media],
    connectionIds: ids,
    connectionOverrides: {
      [ids[0]]: { bodyOverride: "LinkedIn version" },
      [ids[1]]: { bodyOverride: "X version" },
    },
    scheduledAt: "2099-10-22T18:00:00Z",
    asDraft: false,
  });
});

it("executes the documented video example as one draft with three platform targets", async () => {
  const example = JSON.parse(bentoToolsReference.match(/```json\n([\s\S]*?)\n```/)![1]);
  example.media[0].key = `users/${authInfo.extra!.userId}/video/example.mp4`;
  const save = vi.fn(async (_userId: string, input: unknown) => socialPostInputSchema.parse(input));
  const tools = createBentoAppTools(
    {
      userId: String(authInfo.extra!.userId),
      accessToken: authInfo.token,
      supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
    },
    "https://app.example.com",
    { ...defaultBentoMcpOperations, saveSocialPostForUser: save },
  );
  await tools.get("create_social_post")!.execute(example);
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][1]).toMatchObject({
    asDraft: true,
    publishNow: false,
    scheduledAt: null,
    connectionIds: example.connectionIds,
    connectionOverrides: example.connectionOverrides,
    media: example.media,
    providerSettings: {
      youtube: { titleOverride: "Building our first version", youtubePrivacy: "public" },
    },
  });
});

describe("external post read compatibility", () => {
  it("gives text-only clients the complete sanitized posts and preserves compact internal reads", async () => {
    const posts = [
      {
        id: "post-1",
        created_at: "2026-10-19T00:00:00Z",
        body: "Exact caption",
        media: [{ key: "owner/video.mp4" }],
        targets: [
          {
            provider: "instagram",
            provider_settings: { bodyOverride: "Platform caption", trialReel: true },
          },
        ],
      },
    ];
    const listSocialPosts = vi.fn(async () => ({
      posts,
      pagination: { limit: 30, hasMore: true, nextCursor: "next-page" },
      provenance: { source: "stored_scheduler" },
    }));
    const getSocialPost = vi.fn(async () => ({
      post: posts[0],
      attempts: [],
      attemptsPagination: { hasMore: false, nextCursor: null },
    }));
    const operations = {
      ...defaultBentoMcpOperations,
      listSocialPosts,
      getSocialPost,
    } as unknown as typeof defaultBentoMcpOperations;
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", operations),
    );
    const args = { provider: "instagram", targetStatus: "published", limit: 30 };
    const response = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_social_posts", arguments: args },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
    expect(result.structuredContent).toMatchObject({
      posts,
      pagination: { hasMore: true, nextCursor: "next-page" },
    });
    expect(listSocialPosts).toHaveBeenCalledWith(
      authInfo.extra!.userId,
      undefined,
      30,
      expect.objectContaining({ provider: "instagram", targetStatus: "published" }),
    );
    const tools = createBentoAppTools(
      {
        userId: String(authInfo.extra!.userId),
        accessToken: authInfo.token,
        supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
      },
      "https://app.bento.surf",
      operations,
    );
    const internal = await tools.get("list_social_posts")!.execute(args);
    expect(internal.content).toHaveLength(1);
    expect(internal.structuredContent.posts).toEqual(posts);
    const detail = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "get_social_post",
          arguments: { id: "10000000-0000-4000-8000-000000000001" },
        },
      }),
      { authInfo },
    );
    const detailResult = (await payload(detail)).result;
    expect(JSON.parse(detailResult.content[1].text)).toEqual(detailResult.structuredContent);
  });
  it("scrubs legacy reads equally in JSON text and structured data", async () => {
    const getCommunityWorkspace = vi.fn(async () => ({
      grants: [{ id: "grant-1", token_hash: "secret", expires_at: "2026-12-01" }],
      settings: { access_token: "secret" },
      media: [{ key: "owner/asset.png" }],
    }));
    const operations = {
      ...defaultBentoMcpOperations,
      getCommunityWorkspace,
    } as unknown as typeof defaultBentoMcpOperations;
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", operations),
    );
    const response = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get_community_workspace", arguments: {} },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(JSON.parse(result.content[1].text)).toEqual(result.structuredContent);
    expect(result.structuredContent.community).toEqual({
      grants: [{ id: "grant-1", expires_at: "2026-12-01" }],
      settings: {},
      media: [{ key: "owner/asset.png" }],
    });
  });
});

describe("creator app feature parity", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const channelId = "10000000-0000-4000-8000-000000000002";
  function registry(overrides: Partial<typeof defaultBentoMcpOperations> = {}) {
    return createBentoAppTools(
      {
        userId: String(authInfo.extra!.userId),
        accessToken: authInfo.token,
        supabase: {} as Parameters<typeof createBentoAppTools>[0]["supabase"],
      },
      "https://app.bento.surf",
      { ...defaultBentoMcpOperations, ...overrides },
    );
  }
  it("accepts a real partial product patch without injecting destructive defaults", async () => {
    const mutateProduct = vi.fn(async (_context, input) => input);
    await registry({ mutateProduct })
      .get("manage_product")!
      .execute({
        action: "update",
        id,
        product: { title: "Renamed" },
      });
    expect(mutateProduct.mock.calls[0][1]).toEqual({
      action: "update",
      id,
      product: { title: "Renamed" },
    });
  });
  it("preserves the documented PWYW offer and a settings patch through the creator executor", async () => {
    const mutateProduct = vi.fn(async (_context, input) => input);
    const tool = registry({ mutateProduct }).get("manage_product")!;
    const create = documentedPayWhatYouWantProduct();
    await tool.execute(create);
    const update = {
      action: "update",
      id,
      product: {
        price_amount: 750,
        settings: {
          ...create.product.settings,
          payWhatYouWant: { minimumAmount: 750, maximumAmount: null },
        },
      },
    };
    await tool.execute(update);
    expect(mutateProduct.mock.calls.map((call) => call[1])).toEqual([create, update]);
    expect(mutateProduct.mock.calls[1][1].product).not.toHaveProperty("kind");
    expect(mutateProduct.mock.calls[1][1].product).not.toHaveProperty("pricing_type");
  });
  it.each(["priority_dm", "bundle"])(
    "advertises %s and defers omitted creation currency to the account",
    async (kind) => {
      const mutateProduct = vi.fn(async (_context, input) => input);
      await registry({ mutateProduct })
        .get("manage_product")!
        .execute({
          action: "create",
          product: {
            kind,
            title: "Offer",
            pricing_type: "free",
            price_amount: 0,
            cta_label: "Open",
          },
        });
      expect(mutateProduct.mock.calls[0][1]).toMatchObject({ product: { kind } });
      expect(
        (mutateProduct.mock.calls[0][1] as { product: Record<string, unknown> }).product,
      ).not.toHaveProperty("currency");
    },
  );
  it("exposes default currency and Link app visibility through their actual actions", async () => {
    const mutateProduct = vi.fn(async (_context, input) => input);
    const mutatePage = vi.fn(async (_context, input) => input);
    await registry({ mutateProduct, mutatePage })
      .get("manage_product")!
      .execute({ action: "set_default_currency", currency: "inr" });
    await registry({ mutatePage })
      .get("manage_page")!
      .execute({ action: "set_app_visibility", system: "community", visible: true });
    expect(mutateProduct.mock.calls[0][1]).toEqual({
      action: "set_default_currency",
      currency: "inr",
    });
    expect(mutatePage.mock.calls[0][1]).toEqual({
      action: "set_app_visibility",
      system: "community",
      visible: true,
    });
  });
  it("preserves the owned Store navigation toggle", async () => {
    const updateCreatorProfile = vi.fn(async (_context, input) => input);
    await registry({ updateCreatorProfile })
      .get("update_profile")!
      .execute({ store_page_enabled: true });
    expect(updateCreatorProfile.mock.calls[0][1]).toEqual({ store_page_enabled: true });
  });
  it("discovers channel mutation and passes a selected channel to the read operation", async () => {
    const getCommunityWorkspace = vi.fn(async () => ({}));
    const mutateCommunity = vi.fn(async (_context, input) => input);
    const tools = registry({
      getCommunityWorkspace:
        getCommunityWorkspace as unknown as typeof defaultBentoMcpOperations.getCommunityWorkspace,
      mutateCommunity,
    });
    await tools.get("get_community_workspace")!.execute({ productId: id, channelId });
    expect(getCommunityWorkspace).toHaveBeenCalledWith(expect.anything(), id, channelId);
    await tools.get("manage_community")!.execute({
      action: "create_channel",
      productId: id,
      name: "Updates",
      postingMode: "creator",
    });
    expect(mutateCommunity.mock.calls[0][1]).toMatchObject({
      action: "create_channel",
      productId: id,
      postingMode: "creator",
    });
  });
});

// Exercise SDK conversion as well as the in-app registry: clients consume tools/list.
describe("MCP creator contracts over JSON-RPC", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  it("discovers and executes PWYW creation and edits over the real SDK without losing nested settings", async () => {
    const mutateProduct = vi.fn(async (_context, input) => input);
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
        ...defaultBentoMcpOperations,
        mutateProduct,
      }),
    );
    const rpc = async (method: string, params: Record<string, unknown>) =>
      payload(
        await handler.fetch(request({ jsonrpc: "2.0", id: 1, method, params }), { authInfo }),
      );
    const listed = await rpc("tools/list", {});
    expect(listed.error).toBeUndefined();
    const tool = listed.result.tools.find(
      (candidate: { name: string }) => candidate.name === "manage_product",
    );
    const branches = tool.inputSchema.anyOf ?? tool.inputSchema.oneOf;
    const createSchema = branches.find(
      (branch: { properties: { action: { const: string } } }) =>
        branch.properties.action.const === "create",
    );
    expect(createSchema.properties.product.properties.pricing_type.enum).toEqual([
      "free",
      "one_time",
      "subscription",
    ]);
    expect(createSchema.properties.product.properties.settings.type).toBe("object");

    const create = documentedPayWhatYouWantProduct();
    const update = {
      action: "update",
      id,
      product: {
        price_amount: 1000,
        settings: {
          ...create.product.settings,
          payWhatYouWant: { minimumAmount: 1000, maximumAmount: null },
        },
      },
    };
    for (const args of [create, update]) {
      const called = await rpc("tools/call", { name: tool.name, arguments: args });
      expect(called.error).toBeUndefined();
      expect(called.result.isError).not.toBe(true);
      expect(called.result.structuredContent).toEqual({ result: args });
      expect(JSON.parse(called.result.content[1].text)).toEqual(called.result.structuredContent);
    }
    expect(mutateProduct.mock.calls.map((call) => call[1])).toEqual([create, update]);
  });
  it("lists serializable Community and Newsletter actions and executes partial edits", async () => {
    const mutateProduct = vi.fn(async (_context, input) => input);
    const mutateNewsletter = vi.fn(async (_context, input) => input);
    const mutateCommunity = vi.fn(async (_context, input) => input);
    const handler = createMcpHandler(() =>
      createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
        ...defaultBentoMcpOperations,
        mutateProduct,
        mutateNewsletter,
        mutateCommunity,
      }),
    );
    const rpc = async (method: string, params: Record<string, unknown>) =>
      payload(
        await handler.fetch(request({ jsonrpc: "2.0", id: 1, method, params }), { authInfo }),
      );
    const listed = await rpc("tools/list", {});
    expect(listed.error).toBeUndefined();
    const schemas = JSON.stringify(listed.result.tools);
    for (const action of [
      "create_channel",
      "save_channel",
      "update_branding",
      "set_default_currency",
      "set_app_visibility",
      "save_paid_offer",
      "create_publication",
    ]) {
      expect(schemas).toContain(action);
    }
    for (const [name, args] of [
      ["manage_product", { action: "update", id, product: { title: "Only title" } }],
      [
        "manage_newsletter",
        {
          action: "save_paid_offer",
          publicationId: id,
          priceAmount: 1000,
          billingInterval: "month",
          currency: "INR",
        },
      ],
      [
        "manage_community",
        {
          action: "update_branding",
          productId: id,
          communityAvatarUrl: "https://example.com/avatar.png",
          communityCoverUrl: null,
        },
      ],
    ] as const) {
      const called = await rpc("tools/call", { name, arguments: args });
      expect(called.error).toBeUndefined();
      expect(called.result.isError).not.toBe(true);
      expect(JSON.parse(called.result.content[1].text)).toEqual(called.result.structuredContent);
    }
    expect(mutateProduct.mock.calls[0][1]).toEqual({
      action: "update",
      id,
      product: { title: "Only title" },
    });
    expect(mutateNewsletter.mock.calls[0][1]).toMatchObject({
      action: "save_paid_offer",
      currency: "inr",
    });
    expect(mutateCommunity).toHaveBeenCalledOnce();
  });
});

describe("scheduled X Auto-DM scope through MCP", () => {
  it.each([
    { triggerType: "dm_keyword" },
    { triggerType: "any_dm" },
    { connectionId: "00000000-0000-4000-8000-000000000099" },
  ])("rejects rebinding a scheduled rule: %j", async (change) => {
    const id = "00000000-0000-4000-8000-000000000020";
    const current = {
      id,
      connection_id: "00000000-0000-4000-8000-000000000010",
      source_post_id: "post",
      name: "Post reply",
      trigger_type: "mention_keyword",
      keywords: ["link"],
      match_type: "contains",
      reply_message: "Here is the link",
      enabled: false,
    };
    const write = vi.fn();
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: current, error: null }),
      update: write,
    };
    mcpMocks.from.mockReturnValue(chain);
    mcpMocks.requirePlanEntitlement.mockResolvedValue("creator_plus");
    await expect(
      defaultBentoMcpOperations.saveAutoDmAutomation(authInfo.extra?.userId as string, "twitter", {
        id,
        ...change,
      }),
    ).rejects.toThrow("belongs to its scheduled post and account");
    expect(write).not.toHaveBeenCalled();
  });
});

it("scopes Claude Brain, analytics and draft calls to the selected workspace", async () => {
  const workspaceId = "99999999-9999-4999-8999-999999999999";
  const brain = vi.fn().mockResolvedValue({ items: [] });
  const analytics = vi.fn().mockResolvedValue({ socialContent: [] });
  const save = vi.fn().mockResolvedValue({ id: workspaceId, status: "draft" });
  const handler = createMcpHandler(() =>
    createBentoMcpServer(authInfo, "https://mcp.bento.surf", {
      ...defaultBentoMcpOperations,
      resolveMcpWorkspaceId: vi.fn().mockResolvedValue(workspaceId),
      getMcpContentBrain: brain,
      getAnalyticsWorkspace: analytics,
      saveSocialPostForUser: save,
    }),
  );
  for (const [name, args] of [
    ["get_content_brain", {}],
    ["get_analytics_workspace", { range: "7d" }],
    [
      "draft_social_post",
      { body: "An Instagram script", contentKind: "script", clientRequestId: "morning-1" },
    ],
  ] as const) {
    const response = await handler.fetch(
      request({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: { name, arguments: { ...args, workspaceId } },
      }),
      { authInfo },
    );
    const result = (await payload(response)).result;
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result.structuredContent.workspaceId).toBe(workspaceId);
  }
  expect(brain).toHaveBeenCalledWith(workspaceId);
  expect(analytics).toHaveBeenCalledWith(
    expect.objectContaining({ userId: workspaceId }),
    expect.objectContaining({ includeSite: false }),
  );
  expect(save).toHaveBeenCalledWith(
    workspaceId,
    expect.objectContaining({
      asDraft: true,
      scheduledAt: null,
      publishNow: false,
      clientRequestId: "morning-1",
      contentKind: "script",
    }),
  );
});

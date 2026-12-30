/* eslint-disable @typescript-eslint/no-explicit-any -- In-memory provider/database boundaries. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  connection: {} as any,
  rule: {} as any,
  patches: [] as any[],
  connectionError: false,
  receiptError: false,
  rpc: vi.fn(),
  token: vi.fn(),
  budget: vi.fn(),
  entitlement: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: state.rpc,
    from: (table: string) => {
      let patch: any;
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        update: (value: any) => {
          patch = value;
          state.patches.push(value);
          return chain;
        },
        then: (resolve: any) => {
          const error =
            (table === "social_connections" && state.connectionError) ||
            (patch?.status === "sent" && state.receiptError);
          return Promise.resolve({
            error: error ? { message: "database unavailable" } : null,
            data:
              table === "social_connections"
                ? [state.connection]
                : table === "twitter_dm_automations"
                  ? [state.rule]
                  : null,
          }).then(resolve);
        },
      };
      return chain;
    },
  },
}));
vi.mock("./social-publisher.server", () => ({
  accessTokenForConnection: state.token,
  ProviderError: class extends Error {
    retryable = false;
  },
}));
vi.mock("./provider-budget.server", () => ({
  reserveProviderUsage: state.budget,
  reserveXRead: vi.fn(),
  xBackgroundReadsEnabled: () => false,
  ProviderBudgetError: class extends Error {},
}));
vi.mock("./plan.server", () => ({ hasPlanEntitlement: state.entitlement }));
vi.mock("./posthog.server", () => ({ captureServerException: vi.fn() }));
import { processTwitterDmQueueMessage, type TwitterDmQueueMessage } from "./twitter-auto-dm.server";
const message: TwitterDmQueueMessage = {
  kind: "twitter_dm_event",
  event: {
    externalEventId: "dm:message",
    twitterUserId: "owner",
    eventType: "dm",
    sourceId: "message",
    senderId: "recipient",
    senderUsername: "alice",
    text: "info",
    occurredAt: null,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("X_CLIENT_SECRET", "synthetic-signing-secret");
  state.connection = {
    id: "connection",
    user_id: "workspace",
    provider_user_id: "owner",
    provider_handle: "creator",
    status: "active",
    connection_health: "healthy",
    reauth_required: false,
    scopes: ["tweet.read", "users.read", "dm.read", "dm.write", "offline.access"],
    webhook_fields: ["direct_messages", "mentions", "replies", "likes", "retweets"],
    token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    last_verified_at: new Date().toISOString(),
  };
  state.rule = {
    id: "rule",
    connection_id: "connection",
    trigger_type: "dm_keyword",
    keywords: ["info"],
    excluded_keywords: [],
    match_type: "contains",
    reply_message: "Requested details",
  };
  state.patches = [];
  state.connectionError = false;
  state.receiptError = false;
  state.rpc.mockResolvedValue({ data: [{ event_id: "event", should_process: true }], error: null });
  state.token.mockResolvedValue("synthetic-token");
  state.budget.mockResolvedValue(undefined);
  state.entitlement.mockResolvedValue(true);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ data: { dm_event_id: "receipt" } })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("X Auto-DM worker delivery", () => {
  it("matches a rule, reserves workspace budgets and records the X receipt", async () => {
    await expect(processTwitterDmQueueMessage(message)).resolves.toEqual({ sent: true });
    expect(fetch).toHaveBeenCalledWith(
      "https://api.x.com/2/dm_conversations/with/recipient/messages",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ text: "Requested details" }),
      }),
    );
    expect(state.budget).toHaveBeenCalledWith("x_dm_deliveries", 1, { workspaceId: "workspace" });
    expect(state.budget).toHaveBeenCalledWith("x_write_actions", 1, { workspaceId: "workspace" });
    expect(state.patches.at(-1)).toMatchObject({
      status: "sent",
      response_id: "receipt",
      automation_id: "rule",
      connection_id: "connection",
    });
  });
  it("does not send a duplicate queue delivery", async () => {
    state.rpc.mockResolvedValue({
      data: [{ event_id: "event", should_process: false }],
      error: null,
    });
    await expect(processTwitterDmQueueMessage(message)).resolves.toEqual({ duplicate: true });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps a temporary database failure retryable before sending", async () => {
    state.connectionError = true;
    await expect(processTwitterDmQueueMessage(message)).rejects.toThrow(
      "Unable to load the X account",
    );
    expect(state.patches.at(-1)).toMatchObject({ status: "failed", processed_at: null });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not make a confirmed send retryable if saving its receipt fails", async () => {
    state.receiptError = true;
    await expect(processTwitterDmQueueMessage(message)).rejects.toThrow(
      "Unable to update X automation activity",
    );
    expect(state.patches.some((p) => p.status === "failed")).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    state.rpc.mockResolvedValue({
      data: [{ event_id: "event", should_process: false }],
      error: null,
    });
    await expect(processTwitterDmQueueMessage(message)).resolves.toEqual({ duplicate: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([429, 503])("retries explicit transient provider rejection %i", async (status) => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ title: "Unavailable" }, { status }));
    await expect(processTwitterDmQueueMessage(message)).rejects.toMatchObject({ retryable: true });
    expect(state.patches.at(-1)).toMatchObject({ status: "failed", processed_at: null });
  });
  it("records closed DMs as a terminal failure", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ title: "Cannot send" }, { status: 403 }));
    await expect(processTwitterDmQueueMessage(message)).resolves.toEqual({ failed: true });
    expect(state.patches.at(-1)).toMatchObject({
      status: "failed",
      processed_at: expect.any(String),
    });
  });
  it("records an uncertain network outcome without replaying the send", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError("network lost"));
    await expect(processTwitterDmQueueMessage(message)).resolves.toEqual({ failed: true });
    expect(state.patches.at(-1)).toMatchObject({
      error_code: "delivery_outcome_unknown",
      processed_at: expect.any(String),
    });
  });
  it("requires the subscription for the received event, even for an enabled saved rule", async () => {
    state.connection.webhook_fields = ["direct_messages"];
    state.rule.trigger_type = "mention_keyword";
    await expect(
      processTwitterDmQueueMessage({
        kind: "twitter_dm_event",
        event: { ...message.event, eventType: "mention" },
      }),
    ).resolves.toEqual({ ignored: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(state.patches.at(-1)).toMatchObject({ error_code: "connection_not_ready" });
  });
  it("fails closed before the provider when its delivery budget is exhausted", async () => {
    state.budget.mockRejectedValue(new Error("budget exhausted"));
    await expect(processTwitterDmQueueMessage(message)).resolves.toEqual({ failed: true });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not send when no keyword matches", async () => {
    state.rule.keywords = ["other"];
    await expect(processTwitterDmQueueMessage(message)).resolves.toEqual({ ignored: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(state.patches.at(-1)).toMatchObject({ error_code: "no_match" });
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
/* eslint-disable @typescript-eslint/no-explicit-any -- Exercise server handlers with isolated auth and database boundaries. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: {} as any,
  automation: {} as any,
  from: vi.fn(),
  write: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (input: any) => input;
    const chain: any = {
      middleware: () => chain,
      validator: (next: any) => {
        validate = next;
        return chain;
      },
      handler:
        (fn: any) =>
        ({ data }: any) =>
          fn({ data: validate(data), context: { userId: "owner" } }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("./plan.server", () => ({
  hasPlanEntitlement: async () => true,
  requirePlanEntitlement: vi.fn(),
  getPlan: async () => "creator_plus",
}));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
vi.mock("./auto-dm-metrics.server", () => ({ loadAutoDmMetrics: async () => new Map() }));
vi.mock("./secret-crypto.server", () => ({ isServerSecretEncryptionKeyValid: () => true }));
vi.mock("./twitter-auto-dm.server", () => ({
  refreshTwitterAutoDmHealth: mocks.refresh,
  twitterWebhookAppConfigured: () => true,
}));

import {
  preflightTwitterAutoDmAutomation,
  saveTwitterAutoDmAutomation,
  setTwitterAutoDmEnabled,
} from "./twitter-auto-dm.functions";

const connectionId = "11111111-1111-4111-8111-111111111111";
const automationId = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.connection = {
    id: connectionId,
    provider_handle: "creator",
    status: "active",
    connection_health: "healthy",
    reauth_required: false,
    scopes: ["tweet.read", "users.read", "dm.read", "dm.write", "offline.access"],
    webhook_fields: ["direct_messages"],
    token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    last_verified_at: new Date().toISOString(),
  };
  mocks.automation = {
    id: automationId,
    connection_id: connectionId,
    name: "Send a link",
    trigger_type: "mention_keyword",
    keywords: ["link"],
    reply_message: "Here is the link",
    match_type: "contains",
    enabled: false,
  };
  mocks.refresh.mockResolvedValue({
    fields: ["direct_messages"],
    verifiedAt: new Date().toISOString(),
  });
  mocks.from.mockImplementation((table: string) => {
    const rows =
      table === "social_connections"
        ? [{ ...mocks.connection }]
        : table === "twitter_dm_automations"
          ? [mocks.automation]
          : [];
    const query: any = {
      select: () => query,
      eq: () => query,
      in: () => query,
      neq: () => query,
      order: () => query,
      limit: () => query,
      insert: (row: any) => {
        mocks.write(row);
        return query;
      },
      update: (row: any) => {
        mocks.write(row);
        return query;
      },
      maybeSingle: async () => ({ data: rows[0] || null, error: null }),
      then: (resolve: any) => Promise.resolve({ data: rows, error: null }).then(resolve),
    };
    return query;
  });
});

function draft(
  triggerType: "mention_keyword" | "any_mention" | "any_like" | "any_retweet" | "dm_keyword",
  enabled = true,
) {
  return {
    connectionId,
    name: "Send a link",
    triggerType,
    keywords: ["link"],
    replyMessage: "Here is the link",
    enabled,
  };
}

describe("X Auto-DM trigger readiness", () => {
  it.each(["mention_keyword", "any_mention", "any_like", "any_retweet"] as const)(
    "rejects save, enable and preflight for %s on a DM-only account",
    async (trigger) => {
      mocks.automation.trigger_type = trigger;
      await expect(saveTwitterAutoDmAutomation({ data: draft(trigger) })).rejects.toThrow(
        "Contact Bento support",
      );
      await expect(
        setTwitterAutoDmEnabled({ data: { id: automationId, enabled: true } }),
      ).rejects.toThrow("Contact Bento support");
      await expect(
        preflightTwitterAutoDmAutomation({ data: { id: automationId } }),
      ).rejects.toThrow("Contact Bento support");
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(mocks.write).not.toHaveBeenCalled();
    },
  );

  it("allows an unsupported rule to be saved paused", async () => {
    await saveTwitterAutoDmAutomation({ data: draft("mention_keyword", false) });
    expect(mocks.write).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false, trigger_type: "mention_keyword" }),
    );
  });

  it("allows DM-keyword rules and reports trigger-specific readiness", async () => {
    const dashboard = await saveTwitterAutoDmAutomation({ data: draft("dm_keyword") });
    expect(dashboard).toMatchObject({ advancedAutoDm: true, locked: false });
    expect(mocks.write).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, trigger_type: "dm_keyword" }),
    );
    expect(dashboard.connections[0].triggerReadiness.dm_keyword.ready).toBe(true);
    expect(dashboard.connections[0].triggerReadiness.mention_keyword.ready).toBe(false);
    mocks.automation.trigger_type = "dm_keyword";
    await expect(
      preflightTwitterAutoDmAutomation({ data: { id: automationId } }),
    ).resolves.toMatchObject({ checks: { connectionHealthy: true } });
  });

  it("checks the refreshed subscription and token instead of the stale snapshot", async () => {
    mocks.connection.token_expires_at = new Date(Date.now() - 1000).toISOString();
    mocks.refresh.mockImplementationOnce(async () => {
      mocks.connection.webhook_fields = [
        "direct_messages",
        "mentions",
        "replies",
        "likes",
        "retweets",
      ];
      mocks.connection.token_expires_at = new Date(Date.now() + 3_600_000).toISOString();
      return { fields: mocks.connection.webhook_fields, verifiedAt: new Date().toISOString() };
    });
    await expect(
      preflightTwitterAutoDmAutomation({ data: { id: automationId } }),
    ).resolves.toMatchObject({ checks: { connectionHealthy: true } });
  });
});

describe("X Auto-DM activity", () => {
  it("filters ignored webhook events before limiting recent activity", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/lib/twitter-auto-dm.functions.ts"),
      "utf8",
    );
    const query = source.slice(
      source.indexOf('.from("twitter_dm_events")'),
      source.indexOf(
        ": Promise.resolve({ data: [], error: null })",
        source.indexOf('.from("twitter_dm_events")'),
      ),
    );

    expect(query).toContain('.neq("status", "ignored")');
    expect(query.indexOf('.neq("status", "ignored")')).toBeLessThan(query.indexOf(".limit(50)"));
  });
});

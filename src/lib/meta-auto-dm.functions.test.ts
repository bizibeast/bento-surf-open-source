/* eslint-disable @typescript-eslint/no-explicit-any -- Isolated database boundary for server handlers. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  requirePlan: vi.fn(),
  owner: "workspace-a",
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (handler: unknown) => handler,
  createServerFn: () => {
    let validate = (input: any) => input;
    const chain: any = {
      middleware: () => chain,
      validator: (fn: any) => {
        validate = fn;
        return chain;
      },
      handler:
        (fn: any) =>
        (input: any = {}) =>
          fn({ data: validate(input.data), context: { userId: mocks.owner } }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      const filters: Array<(row: any) => boolean> = [];
      let update: Record<string, unknown> | undefined;
      const result = () => {
        const rows = (mocks.rows[table] || []).filter((row) =>
          filters.every((filter) => filter(row)),
        );
        if (update) rows.forEach((row) => Object.assign(row, update));
        return rows;
      };
      const chain: any = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters.push((row) => row[column] === value);
          return chain;
        },
        in: (column: string, values: unknown[]) => {
          filters.push((row) => values.includes(row[column]));
          return chain;
        },
        or: () => chain,
        order: () => chain,
        limit: () => chain,
        update: (value: Record<string, unknown>) => {
          update = value;
          return chain;
        },
        maybeSingle: async () => ({ data: result()[0] ?? null, error: null }),
        then: (resolve: any) => Promise.resolve({ data: result(), error: null }).then(resolve),
      };
      return chain;
    },
  },
}));
vi.mock("./plan.server", () => ({
  getPlan: async () => "creator_plus",
  hasPlanEntitlement: async () => true,
  requirePlanEntitlement: mocks.requirePlan,
}));
vi.mock("./auto-dm-metrics.server", () => ({ loadAutoDmMetrics: async () => new Map() }));
vi.mock("./secret-crypto.server", () => ({ isServerSecretEncryptionKeyValid: () => true }));
vi.mock("./instagram-auto-dm.server", () => ({
  instagramMetaAccessLevel: () => "advanced_access",
}));
vi.mock("./facebook-auto-dm.server", () => ({ facebookMetaAccessLevel: () => "advanced_access" }));
import {
  getInstagramAutoDmDashboard,
  setInstagramAutoDmEnabled,
} from "./instagram-auto-dm.functions";
import { getFacebookAutoDmDashboard, setFacebookAutoDmEnabled } from "./facebook-auto-dm.functions";

const id = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows = {};
  mocks.owner = "workspace-a";
  mocks.requirePlan.mockResolvedValue(undefined);
});

describe.each([
  ["instagram", getInstagramAutoDmDashboard, setInstagramAutoDmEnabled],
  ["facebook", getFacebookAutoDmDashboard, setFacebookAutoDmEnabled],
] as const)("%s saved Auto DMs", (provider, dashboard, toggle) => {
  const table = `${provider}_dm_automations`;
  function saved(enabled = true) {
    return {
      id,
      user_id: "workspace-a",
      connection_id: "archived-connection",
      name: "Saved rule",
      enabled,
      reply_message: "Saved reply",
    };
  }
  it("lists every saved rule without a connection, including paused rules, but excludes other workspaces", async () => {
    mocks.rows[table] = [
      saved(),
      { ...saved(false), id: crypto.randomUUID() },
      { ...saved(), id: crypto.randomUUID(), user_id: "workspace-b" },
    ];
    const result = await dashboard();
    expect(result.automations).toHaveLength(2);
    expect(result.automations.map((row: { enabled: boolean }) => row.enabled)).toEqual([
      true,
      false,
    ]);
    expect(
      result.automations.every((row: { connectionReady: boolean }) => !row.connectionReady),
    ).toBe(true);
  });
  it.each([true, false])(
    "saves enabled=%s while disconnected without changing credentials",
    async (enabled) => {
      mocks.rows[table] = [saved(!enabled)];
      mocks.rows.social_connections = [
        {
          id: "archived-connection",
          user_id: "workspace-a",
          provider,
          status: "revoked",
          access_token: "",
          reauth_required: true,
          provider_handle: "saved-account",
        },
      ];
      const result = await toggle({ data: { id, enabled } });
      expect(result.automations[0]).toMatchObject({ enabled, connectionReady: false });
      expect(result.connections).toEqual([]);
      expect(result.automations[0].connectionHandle).toBe("saved-account");
      expect(result).toMatchObject({ advancedAutoDm: true, locked: false });
      expect(mocks.rows.social_connections[0]).toMatchObject({
        status: "revoked",
        access_token: "",
      });
    },
  );
  it("cannot toggle another workspace's rule", async () => {
    mocks.rows[table] = [{ ...saved(), user_id: "workspace-b" }];
    await expect(toggle({ data: { id, enabled: false } })).rejects.toThrow("Automation not found");
    expect(mocks.rows[table][0].enabled).toBe(true);
  });
  it("always lets an owner turn a rule off when their plan has expired", async () => {
    mocks.rows[table] = [saved()];
    mocks.requirePlan.mockRejectedValue(new Error("Plan unavailable"));
    await toggle({ data: { id, enabled: false } });
    expect(mocks.rows[table][0].enabled).toBe(false);
    expect(mocks.requirePlan).not.toHaveBeenCalled();
    await expect(toggle({ data: { id, enabled: true } })).rejects.toThrow("Plan unavailable");
    expect(mocks.rows[table][0].enabled).toBe(false);
  });
});

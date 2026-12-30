/* eslint-disable @typescript-eslint/no-explicit-any -- Stateful database double exercises the public server functions. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ tables: {} as Record<string, any[]> }));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    const chain: any = {
      middleware: () => chain,
      validator: () => chain,
      handler: (fn: any) => (data: any) => fn({ data, context: { userId: "owner" } }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async (name: string) => {
      if (!["instagram_dm_delivery_status", "instagram_dm_link_metrics"].includes(name)) {
        throw new Error(`Unexpected RPC: ${name}`);
      }
      return { data: [], error: null };
    },
    from: (table: string) => {
      const filters: Array<(row: any) => boolean> = [];
      let update: any;
      let remove = false;
      const result = () => {
        const rows = (state.tables[table] || []).filter((row) => filters.every((f) => f(row)));
        if (update) rows.forEach((row) => Object.assign(row, update));
        if (remove) state.tables[table] = state.tables[table].filter((row) => !rows.includes(row));
        return { data: rows, error: null };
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
        order: () => chain,
        limit: () => chain,
        or: () => chain,
        update: (values: any) => {
          update = values;
          return chain;
        },
        delete: () => {
          remove = true;
          return chain;
        },
        single: async () => {
          const r = result();
          return {
            data: r.data[0] || null,
            error: r.data.length === 1 ? null : { message: "Not found" },
          };
        },
        maybeSingle: async () => {
          const r = result();
          return { ...r, data: r.data[0] || null };
        },
        then: (resolve: any) => Promise.resolve(result()).then(resolve),
      };
      return chain;
    },
  },
}));
vi.mock("./plan.server", () => ({
  getPlan: async () => "creator",
  hasPlanEntitlement: async () => true,
  requirePlanEntitlement: vi.fn(),
}));
vi.mock("./auto-dm-metrics.server", () => ({ loadAutoDmMetrics: async () => new Map() }));
vi.mock("./secret-crypto.server", () => ({
  decryptServerSecret: async () => "token",
  encryptServerSecret: async (token: string) => `encrypted:${token}`,
  isServerSecretEncryptionKeyValid: () => true,
}));
vi.mock("./social-avatar.server", () => ({ durableSocialAvatarUrl: async () => null }));
vi.mock("./social-analytics.functions", () => ({ queueInitialSocialInsightsImport: vi.fn() }));
vi.mock("./instagram-auto-dm.server", async (importOriginal) => ({
  ...(await importOriginal<any>()),
  unsubscribeInstagramAccountWebhooks: vi.fn(async () => ({ ok: true })),
}));

import { getInstagramAutoDmDashboard } from "./instagram-auto-dm.functions";
import { getFacebookAutoDmDashboard } from "./facebook-auto-dm.functions";
import { disconnectInstagram } from "./social-connections.functions";
import { disconnectSocialConnection } from "./social-oauth.functions";

beforeEach(() => {
  state.tables = { social_connections: [] };
  for (const provider of ["instagram", "facebook"]) {
    state.tables.social_connections.push({
      id: provider,
      user_id: "owner",
      provider,
      provider_user_id: `${provider}-account`,
      provider_handle: "creator",
      status: "active",
      access_token: "encrypted:access",
      refresh_token: "encrypted:refresh",
      facebook_user_access_token: "encrypted:user",
      reauth_required: false,
      connection_health: "healthy",
    });
    state.tables[`${provider}_dm_automations`] = [
      ...[1, 2, 3].map((index) => ({
        id: `${provider}-${index}`,
        user_id: "owner",
        connection_id: provider,
        name: `Saved reply ${index}`,
        enabled: index !== 3,
        reply_message: "Hello",
      })),
      { id: "other-user-automation", user_id: "other", connection_id: "other" },
    ];
  }
});

for (const [provider, dashboard] of [
  ["instagram", getInstagramAutoDmDashboard],
  ["facebook", getFacebookAutoDmDashboard],
] as const) {
  describe(`${provider} saved Auto-DMs`, () => {
    it("lists every owned automation, including disabled ones, with no connection", async () => {
      state.tables.social_connections = [];
      const data = await (dashboard as any)();
      expect(data.automations.map((row: any) => row.id)).toEqual([
        `${provider}-1`,
        `${provider}-2`,
        `${provider}-3`,
      ]);
      expect(data.automations.every((row: any) => !row.connectionReady)).toBe(true);
      expect(data.automations[2].enabled).toBe(false);
    });

    it("keeps the account identity and all saved replies while removing credentials on disconnect", async () => {
      const disconnect =
        provider === "instagram" ? disconnectInstagram : disconnectSocialConnection;
      await (disconnect as any)({ id: provider });
      const connection = state.tables.social_connections.find((row) => row.id === provider);
      expect(connection).toMatchObject({
        status: "revoked",
        access_token: "",
        refresh_token: null,
        facebook_user_access_token: null,
        reauth_required: true,
      });
      const data = await (dashboard as any)();
      expect(data.automations).toHaveLength(3);
      expect(
        data.automations.every((row: any) => row.connectionNeedsReconnect && !row.connectionReady),
      ).toBe(true);
      expect(data.automations.map((row: any) => row.connectionId)).toEqual([
        provider,
        provider,
        provider,
      ]);
    });

    it("does not disconnect another owner's account", async () => {
      const row = state.tables.social_connections.find((row) => row.id === provider);
      row.user_id = "other";
      const disconnect =
        provider === "instagram" ? disconnectInstagram : disconnectSocialConnection;
      if (provider === "facebook") {
        await expect((disconnect as any)({ id: provider })).rejects.toThrow("selected workspace");
      } else {
        await (disconnect as any)({ id: provider });
      }
      expect(row.status).toBe("active");
      expect(row.access_token).toBe("encrypted:access");
    });
  });
}

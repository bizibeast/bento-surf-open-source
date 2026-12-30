/* eslint-disable @typescript-eslint/no-explicit-any -- Model credential changes while an audit request is in flight. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  token: "saved-token",
  status: "active",
  updates: [] as Record<string, unknown>[],
  fetch: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      let values: Record<string, unknown> | undefined;
      const filters: Record<string, unknown> = {};
      const result = () => {
        if (!values)
          return {
            data: [
              {
                id: "account",
                user_id: "owner",
                provider_user_id: "page",
                access_token: state.token,
              },
            ],
            error: null,
          };
        if (filters.access_token === state.token && filters.status === state.status)
          state.updates.push(values);
        return { data: null, error: null };
      };
      const chain: any = {
        select: () => chain,
        update: (data: Record<string, unknown>) => {
          values = data;
          return chain;
        },
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        or: () => chain,
        order: () => chain,
        limit: () => chain,
        then: (resolve: any) => Promise.resolve(result()).then(resolve),
      };
      return chain;
    },
  },
}));
vi.mock("./secret-crypto.server", () => ({ decryptServerSecret: async (token: string) => token }));
import { auditFacebookConnections, facebookMetaErrorNeedsReauth } from "./facebook-auto-dm.server";
import { instagramMetaErrorNeedsReauth, MetaDeliveryError } from "./instagram-auto-dm.server";

beforeEach(() => {
  state.token = "saved-token";
  state.status = "active";
  state.updates = [];
  state.fetch.mockReset();
  vi.stubGlobal("fetch", state.fetch);
  vi.stubEnv("FACEBOOK_AUTO_DM_PROVIDER_MODE", "live");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Meta account authorization errors", () => {
  it.each(["10", "200", "2500"])(
    "does not disconnect a whole account for operation error %s",
    (code) => {
      const error = new MetaDeliveryError("Operation not allowed for this recipient", code, false);
      expect(instagramMetaErrorNeedsReauth(error)).toBe(false);
      expect(facebookMetaErrorNeedsReauth(error)).toBe(false);
    },
  );
  it.each(["102", "190", "token_decryption_failed"])(
    "still requests reconnection for unusable credentials (%s)",
    (code) => {
      const error = new MetaDeliveryError("Authorization unavailable", code, false);
      expect(instagramMetaErrorNeedsReauth(error)).toBe(true);
      expect(facebookMetaErrorNeedsReauth(error)).toBe(true);
    },
  );
  it("honors Meta's transient flag even on an authorization-shaped error", () => {
    const error = new MetaDeliveryError("Try again", "190", true);
    expect(instagramMetaErrorNeedsReauth(error)).toBe(false);
    expect(facebookMetaErrorNeedsReauth(error)).toBe(false);
  });
});

describe("Facebook connection health", () => {
  it.each([new TypeError("fetch failed"), new DOMException("Timed out", "TimeoutError")])(
    "keeps the last verified state after %s",
    async (error) => {
      state.fetch.mockRejectedValueOnce(error);
      expect(await auditFacebookConnections()).toMatchObject({
        transientFailures: 1,
        actionRequired: 0,
      });
      expect(state.updates).toHaveLength(1);
      expect(Object.keys(state.updates[0])).toEqual(["last_health_check_at"]);
    },
  );
  it("records an actual revocation as requiring reconnect", async () => {
    state.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 190 } }), { status: 400 }),
    );
    expect(await auditFacebookConnections()).toMatchObject({ actionRequired: 1 });
    expect(state.updates).toContainEqual(expect.objectContaining({ reauth_required: true }));
  });
  it.each(["reconnect", "disconnect"])(
    "ignores an old rejection after a concurrent %s",
    async (action) => {
      state.fetch.mockImplementationOnce(async () => {
        state.token = action === "reconnect" ? "new-token" : "";
        state.status = action === "reconnect" ? "active" : "revoked";
        return new Response(JSON.stringify({ error: { code: 190 } }), { status: 400 });
      });
      await auditFacebookConnections();
      expect(state.updates).toEqual([]);
    },
  );
});

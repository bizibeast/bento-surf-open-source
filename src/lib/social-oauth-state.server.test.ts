import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pending: null as null | Record<string, unknown>,
  deleted: 0,
  resolveWorkspace: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({ setCookie: vi.fn() }));
vi.mock("./workspace-session.server", () => ({
  resolveWorkspace: mocks.resolveWorkspace,
  signWorkspaceCookie: vi.fn(),
  workspaceCookieSigningKey: vi.fn(),
  WORKSPACE_COOKIE: "bento_workspace",
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      let deleting = false;
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const chain = {
        select: () => chain,
        delete: () => {
          deleting = true;
          return chain;
        },
        eq: (column: string, value: unknown) => {
          filters.push((row) => row[column] === value);
          return chain;
        },
        gt: (column: string, value: string) => {
          filters.push((row) => String(row[column]) > value);
          return chain;
        },
        maybeSingle: async () => {
          const data =
            mocks.pending && filters.every((matches) => matches(mocks.pending!))
              ? mocks.pending
              : null;
          if (deleting && data) {
            mocks.deleted++;
            mocks.pending = null;
          }
          return { data, error: null };
        },
      };
      return chain;
    },
  },
}));

import { consumeSocialOAuthState } from "./social-oauth-state.server";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pending = {
    id: "nonce",
    provider: "instagram",
    user_id: "original-workspace",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    metadata: {},
  };
  mocks.deleted = 0;
  mocks.resolveWorkspace.mockResolvedValue({ workspaceId: "original-workspace" });
});

it("finishes in the original owned workspace independently of the current cookie", async () => {
  const state = await consumeSocialOAuthState("login", "nonce", "instagram");
  expect(state.user_id).toBe("original-workspace");
  expect(mocks.resolveWorkspace).toHaveBeenCalledWith("login", "original-workspace");
  expect(mocks.deleted).toBe(1);
});

it("does not consume another login's authorization when membership resolves elsewhere", async () => {
  mocks.resolveWorkspace.mockResolvedValue({ workspaceId: "foreign-workspace" });
  await expect(consumeSocialOAuthState("other-login", "nonce", "instagram")).rejects.toThrow();
  expect(mocks.deleted).toBe(0);
  expect(mocks.pending).not.toBeNull();
});

it("allows only one of two concurrent callbacks to exchange a code", async () => {
  const results = await Promise.allSettled([
    consumeSocialOAuthState("login", "nonce", "instagram"),
    consumeSocialOAuthState("login", "nonce", "instagram"),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(mocks.deleted).toBe(1);
});

describe("invalid OAuth links", () => {
  it.each(["expired", "wrong-provider", "missing"])("does not consume %s states", async (kind) => {
    if (kind === "missing") mocks.pending = null;
    if (kind === "expired") mocks.pending!.expires_at = new Date(Date.now() - 1000).toISOString();
    await expect(
      consumeSocialOAuthState(
        "login",
        "nonce",
        kind === "wrong-provider" ? "facebook" : "instagram",
      ),
    ).rejects.toThrow();
    expect(mocks.deleted).toBe(0);
  });
});

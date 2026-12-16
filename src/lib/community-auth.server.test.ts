import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cookie: vi.fn(), billing: vi.fn(), grant: vi.fn() }));
vi.mock("@tanstack/react-start/server", () => ({ getCookie: mocks.cookie }));
vi.mock("./billing-public.server", () => ({ isWorkspacePublicBillingAvailable: mocks.billing }));
vi.mock("./commerce-access.server", async (original) => ({
  ...(await original<typeof import("./commerce-access.server")>()),
  resolveCommerceGrantByToken: mocks.grant,
}));

import {
  COMMUNITY_SESSION_COOKIE,
  communitySessionCookieName,
  communityEmailCodeHash,
  communitySessionMatchesGrant,
  communitySessionTokenFromRequest,
  decryptCommunityEmailCode,
  encryptCommunityEmailCode,
  generateCommunityEmailCode,
  resolveVerifiedCommunityGrant,
  sealCommunityChallengeId,
  openCommunityChallengeId,
} from "./community-auth.server";

const grant = {
  id: "10000000-0000-4000-8000-000000000001",
  creator_id: "10000000-0000-4000-8000-000000000002",
  product_id: "10000000-0000-4000-8000-000000000003",
  buyer_email: "Member@Example.com ",
  status: "active",
  expires_at: null,
};
const token = "a".repeat(43);
function dbFor(session: unknown = { id: "session" }, kind = "paid_community") {
  const calls: Array<[string, unknown[]]> = [];
  const db = {
    from: vi.fn((table: string) => {
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "is", "gt"]) {
        query[method] = (...args: unknown[]) => {
          calls.push([method, args]);
          return query;
        };
      }
      query.maybeSingle = async () => ({
        data: table === "commerce_products" ? { kind } : session,
        error: null,
      });
      return query;
    }),
  };
  return { db, calls };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.billing.mockResolvedValue(true);
  mocks.grant.mockResolvedValue(grant);
  mocks.cookie.mockReturnValue(token);
  process.env.EMAIL_SIGNING_SECRET = "test-only-secret-with-at-least-32-characters";
});

describe("verified community authorization", () => {
  it("denies a bearer link without a verified session, including explicit no-cookie Worker calls", async () => {
    const { db } = dbFor();
    expect(await communitySessionMatchesGrant(db, grant, null)).toBe(false);
    expect(mocks.cookie).not.toHaveBeenCalled();
    expect(await resolveVerifiedCommunityGrant(db, token, "id", null)).toBeNull();
  });
  it("binds sessions to grant and normalized immutable purchase email", async () => {
    const { db, calls } = dbFor();
    expect(await communitySessionMatchesGrant(db, grant)).toBe(true);
    expect(mocks.cookie).toHaveBeenCalledWith(communitySessionCookieName(grant.id));
    expect(calls).toContainEqual(["eq", ["grant_id", grant.id]]);
    expect(calls).toContainEqual(["eq", ["email_normalized", "member@example.com"]]);
    expect(calls).toContainEqual(["is", ["revoked_at", null]]);
    expect(calls.some(([method, args]) => method === "gt" && args[0] === "expires_at")).toBe(true);
  });
  it.each([
    { ...grant, status: "revoked" },
    { ...grant, expires_at: "2000-01-01T00:00:00Z" },
  ])("denies inactive grants even when a session exists", async (inactive) => {
    expect(await communitySessionMatchesGrant(dbFor().db, inactive, token)).toBe(false);
  });
  it("denies paused billing, non-community products and absent/expired/revoked sessions", async () => {
    mocks.billing.mockResolvedValue(false);
    expect(await communitySessionMatchesGrant(dbFor().db, grant, token)).toBe(false);
    mocks.billing.mockResolvedValue(true);
    expect(await communitySessionMatchesGrant(dbFor(null).db, grant, token)).toBe(false);
    expect(
      await communitySessionMatchesGrant(dbFor({ id: "session" }, "course").db, grant, token),
    ).toBe(false);
  });
  it("forces all authorization fields even for a narrow projection", async () => {
    expect(await resolveVerifiedCommunityGrant(dbFor().db, token, "id", token)).toEqual(grant);
    const projection = mocks.grant.mock.calls[0][2] as string;
    for (const field of ["id", "creator_id", "product_id", "buyer_email", "status", "expires_at"]) {
      expect(projection.split(",").map((item) => item.trim())).toContain(field);
    }
  });
  it("parses only the dedicated cookie and treats malformed/duplicate cookies as absent", () => {
    const cookieName = communitySessionCookieName(grant.id);
    expect(
      communitySessionTokenFromRequest(
        new Request("https://example.com", {
          headers: { cookie: `${cookieName}=${token}` },
        }),
        grant.id,
      ),
    ).toBe(token);
    for (const cookie of [
      "other=value",
      `${COMMUNITY_SESSION_COOKIE}=${token}`,
      `${cookieName}=%invalid`,
      `${cookieName}=${token}; ${cookieName}=${token}`,
    ]) {
      expect(
        communitySessionTokenFromRequest(
          new Request("https://example.com", { headers: { cookie } }),
          grant.id,
        ),
      ).toBeNull();
    }
  });
  it("keeps two same-origin communities verified and independently revocable without issuing codes", async () => {
    const other = { ...grant, id: "20000000-0000-4000-8000-000000000001" };
    const cookies: Record<string, string> = {
      [communitySessionCookieName(grant.id)]: token,
      [communitySessionCookieName(other.id)]: "b".repeat(43),
    };
    mocks.cookie.mockImplementation((name: string) => cookies[name]);
    const first = dbFor();
    const second = dbFor();
    for (let visit = 0; visit < 10; visit++) {
      expect(await communitySessionMatchesGrant(first.db, grant)).toBe(true);
      expect(await communitySessionMatchesGrant(second.db, other)).toBe(true);
    }
    expect(await communitySessionMatchesGrant(dbFor(null).db, grant)).toBe(false);
    expect(await communitySessionMatchesGrant(second.db, other)).toBe(true);
    expect(first.calls).toContainEqual(["eq", ["grant_id", grant.id]]);
    expect(second.calls).toContainEqual(["eq", ["grant_id", other.id]]);
  });
  it("resolves the correct grant cookie from raw Worker requests without ambient cookies", async () => {
    const request = new Request("https://example.com", {
      headers: { cookie: `${communitySessionCookieName(grant.id)}=${token}` },
    });
    expect(await resolveVerifiedCommunityGrant(dbFor().db, token, "id", request)).toEqual(grant);
    expect(mocks.cookie).not.toHaveBeenCalled();
  });
});

describe("community one-time codes", () => {
  it("uses randomized opaque response handles so cooldown IDs cannot enumerate membership", async () => {
    const id = "10000000-0000-4000-8000-000000000001";
    const first = await sealCommunityChallengeId(id);
    const second = await sealCommunityChallengeId(id);
    expect(first).not.toBe(second);
    expect(first).not.toContain(id);
    expect(await openCommunityChallengeId(first)).toBe(id);
    expect(await openCommunityChallengeId("invalid")).toBeNull();
    expect(await openCommunityChallengeId("x".repeat(501))).toBeNull();
  });
  it("produces six digits and challenge-bound keyed hashes", async () => {
    for (let i = 0; i < 40; i++) expect(generateCommunityEmailCode()).toMatch(/^\d{6}$/);
    const hash = await communityEmailCodeHash("challenge-one", "012345");
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await communityEmailCodeHash("challenge-two", "012345")).not.toBe(hash);
    process.env.EMAIL_SIGNING_SECRET = "different-secret-with-more-than-32-characters";
    expect(await communityEmailCodeHash("challenge-one", "012345")).not.toBe(hash);
  });
  it("encrypts queued codes with authenticated challenge binding", async () => {
    const encrypted = await encryptCommunityEmailCode("challenge", "012345");
    expect(encrypted).not.toContain("012345");
    expect(await decryptCommunityEmailCode("challenge", encrypted)).toBe("012345");
    await expect(decryptCommunityEmailCode("other", encrypted)).rejects.toThrow();
    process.env.EMAIL_SIGNING_SECRET = "short";
    await expect(communityEmailCodeHash("challenge", "012345")).rejects.toThrow();
  });
});

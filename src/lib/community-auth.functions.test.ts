/* eslint-disable @typescript-eslint/no-explicit-any -- Server-function transport and database boundaries are mocked. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  grant: vi.fn(),
  eligible: vi.fn(),
  rpc: vi.fn(),
  enqueue: vi.fn(),
  setCookie: vi.fn(),
  deleteCookie: vi.fn(),
  cookie: vi.fn(),
  cookies: vi.fn(),
  rate: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (value: any) => value;
    const builder: any = {
      validator: (fn: any) => {
        validate = fn;
        return builder;
      },
      handler:
        (fn: any) =>
        (input: any = {}) =>
          fn({ data: validate(input.data) }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getCookie: mocks.cookie,
  getCookies: mocks.cookies,
  setCookie: mocks.setCookie,
  deleteCookie: mocks.deleteCookie,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mocks.rpc, from: () => ({ update: mocks.update }) },
}));
vi.mock("./commerce-access.server", async (original) => ({
  ...(await original<typeof import("./commerce-access.server")>()),
  resolveCommerceGrantByToken: mocks.grant,
}));
vi.mock("./community-auth.server", async (original) => ({
  ...(await original<typeof import("./community-auth.server")>()),
  communityGrantIsEligible: mocks.eligible,
}));
vi.mock("./email.server", () => ({ enqueueEmail: mocks.enqueue }));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: mocks.rate }));

import {
  logoutCommunityMember,
  requestCommunityEmailCode,
  verifyCommunityEmailCode,
} from "./community-auth.functions";
import {
  COMMUNITY_SESSION_COOKIE,
  communitySessionCookieName,
  decryptCommunityEmailCode,
  sealCommunityChallengeId,
  openCommunityChallengeId,
} from "./community-auth.server";
const input = { token: "a".repeat(43), email: "Member@Example.com" };
const grant = {
  id: "10000000-0000-4000-8000-000000000001",
  product_id: "10000000-0000-4000-8000-000000000002",
  creator_id: "10000000-0000-4000-8000-000000000003",
  buyer_email: "member@example.com",
  status: "active",
  expires_at: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.grant.mockResolvedValue(grant);
  mocks.eligible.mockResolvedValue(true);
  mocks.rpc.mockImplementation(async (name: string, args: any) => ({
    data: name.startsWith("issue_")
      ? { issued: true, challenge_id: args.p_challenge_id }
      : { verified: true },
    error: null,
  }));
  mocks.cookies.mockReturnValue({});
  mocks.setCookie.mockReset();
  mocks.update.mockReturnValue({
    eq: async () => ({ error: null }),
    in: async () => ({ error: null }),
  });
  process.env.EMAIL_SIGNING_SECRET = "test-only-secret-with-at-least-32-characters";
});
describe("community email-code server functions", () => {
  it("returns no member metadata and queues an encrypted challenge through the budgeted outbox", async () => {
    const result = await requestCommunityEmailCode({ data: input });
    expect(result).toEqual({ ok: true, challengeId: expect.any(String) });
    const queued = mocks.enqueue.mock.calls[0][0];
    expect(queued.eventType).toBe("community_email_otp");
    expect(queued.recipientEmail).toBe("member@example.com");
    expect(queued.immediate).toBe(true);
    expect(queued.payload.code).toBeUndefined();
    expect(
      await decryptCommunityEmailCode(
        (await openCommunityChallengeId(result.challengeId))!,
        queued.payload.codeCiphertext,
      ),
    ).toMatch(/^\d{6}$/);
    expect(mocks.rpc.mock.calls[0][1].p_code_hash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("returns the same generic shape without issuing codes for wrong email, missing or ineligible grants", async () => {
    const wrong = await requestCommunityEmailCode({
      data: { ...input, email: "attacker@example.com" },
    });
    mocks.grant.mockResolvedValue(null);
    const absent = await requestCommunityEmailCode({ data: input });
    mocks.grant.mockResolvedValue(grant);
    mocks.eligible.mockResolvedValue(false);
    const inactive = await requestCommunityEmailCode({ data: input });
    for (const result of [wrong, absent, inactive])
      expect(result).toEqual({ ok: true, challengeId: expect.any(String) });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("retains the existing challenge during the SQL resend cooldown without queuing another email", async () => {
    mocks.rpc.mockResolvedValue({
      data: { issued: false, challenge_id: "10000000-0000-4000-8000-000000000004" },
      error: null,
    });
    expect(
      await openCommunityChallengeId(
        (await requestCommunityEmailCode({ data: input })).challengeId,
      ),
    ).toBe("10000000-0000-4000-8000-000000000004");
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("sets only an opaque secure grant-scoped cookie after atomic successful verification", async () => {
    const result = await verifyCommunityEmailCode({
      data: {
        ...input,
        challengeId: await sealCommunityChallengeId("10000000-0000-4000-8000-000000000004"),
        code: "012345",
      },
    });
    expect(result).toEqual({ ok: true });
    expect(mocks.setCookie).toHaveBeenCalledWith(
      communitySessionCookieName(grant.id),
      expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 30 * 86400,
      },
    );
    expect(mocks.rpc.mock.calls[0][1].p_session_token_hash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("never creates a session for failed or mismatched verification", async () => {
    const verify = {
      ...input,
      challengeId: await sealCommunityChallengeId("10000000-0000-4000-8000-000000000004"),
      code: "012345",
    };
    mocks.rpc.mockResolvedValue({ data: { verified: false }, error: null });
    expect(await verifyCommunityEmailCode({ data: verify })).toEqual({ ok: false });
    expect(
      await verifyCommunityEmailCode({ data: { ...verify, email: "wrong@example.com" } }),
    ).toEqual({ ok: false });
    expect(mocks.setCookie).not.toHaveBeenCalled();
  });
  it("returns generic verification failure for malformed opaque handles", async () => {
    expect(
      await verifyCommunityEmailCode({
        data: { ...input, challengeId: "malformed", code: "012345" },
      }),
    ).toEqual({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.setCookie).not.toHaveBeenCalled();
  });
  it("revokes and clears both independent community cookies without touching unrelated cookies", async () => {
    const otherId = "20000000-0000-4000-8000-000000000001";
    mocks.cookies.mockReturnValue({
      [communitySessionCookieName(grant.id)]: "a".repeat(43),
      [communitySessionCookieName(otherId)]: "b".repeat(43),
      unrelated: "kept",
    });
    expect(await logoutCommunityMember()).toEqual({ ok: true });
    expect(mocks.update).toHaveBeenCalledWith({ revoked_at: expect.any(String) });
    expect(mocks.deleteCookie).toHaveBeenCalledWith(
      communitySessionCookieName(grant.id),
      expect.objectContaining({ secure: true, httpOnly: true, path: "/" }),
    );
    expect(mocks.deleteCookie).toHaveBeenCalledWith(
      communitySessionCookieName(otherId),
      expect.any(Object),
    );
    expect(mocks.deleteCookie.mock.calls.some(([name]) => name === "unrelated")).toBe(false);
  });
  it("keeps separately verified communities signed in on the same origin", async () => {
    const other = { ...grant, id: "20000000-0000-4000-8000-000000000001" };
    const jar: Record<string, string> = {};
    mocks.cookies.mockImplementation(() => jar);
    mocks.setCookie.mockImplementation((name: string, value: string) => {
      jar[name] = value;
    });
    mocks.grant.mockResolvedValueOnce(grant).mockResolvedValueOnce(other);
    const challengeId = await sealCommunityChallengeId("10000000-0000-4000-8000-000000000004");
    expect(
      await verifyCommunityEmailCode({ data: { ...input, challengeId, code: "012345" } }),
    ).toEqual({ ok: true });
    expect(
      await verifyCommunityEmailCode({ data: { ...input, challengeId, code: "012345" } }),
    ).toEqual({ ok: true });
    expect(Object.keys(jar)).toEqual([
      communitySessionCookieName(grant.id),
      communitySessionCookieName(other.id),
    ]);
    expect(mocks.deleteCookie).not.toHaveBeenCalled();
  });
  it("bounds retained communities to eight cookies without revoking other grants' sessions", async () => {
    const jar = Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [
        `${COMMUNITY_SESSION_COOKIE}_${index.toString(16).padStart(32, "0")}`,
        "a".repeat(43),
      ]),
    );
    mocks.cookies.mockReturnValue(jar);
    const challengeId = await sealCommunityChallengeId("10000000-0000-4000-8000-000000000004");
    expect(
      await verifyCommunityEmailCode({ data: { ...input, challengeId, code: "012345" } }),
    ).toEqual({ ok: true });
    expect(mocks.deleteCookie).toHaveBeenCalledTimes(1);
    expect(mocks.deleteCookie.mock.calls[0][0]).toBe(Object.keys(jar)[0]);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

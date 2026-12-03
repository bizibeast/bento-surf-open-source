/* eslint-disable @typescript-eslint/no-explicit-any -- Exercises the real outbox processor with isolated database and provider boundaries. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  fetch: vi.fn(),
  eligible: vi.fn(),
  decrypt: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock("./community-auth.server", () => ({
  communityGrantIsEligible: mocks.eligible,
  decryptCommunityEmailCode: mocks.decrypt,
}));
import { compareEmailDeliveryPriority } from "./email-daily-cap";
import { processEmailOutbox } from "./email.server";
import { renderBentoEmail, type BentoEmailEvent } from "./email-templates";

const challengeId = "10000000-0000-4000-8000-000000000001";
let challenge: any;
let row: any;
let grant: any;
let post: any;
let channel: any;
beforeEach(() => {
  vi.clearAllMocks();
  for (const [name, value] of Object.entries({
    EMAIL_DELIVERY_MODE: "production",
    EMAIL_SIGNING_SECRET: "test-only-secret-with-at-least-32-characters",
    RESEND_API_KEY: "fake-key",
    RESEND_FROM_EMAIL: "Bento <hello@example.com>",
    RESEND_MIN_INTERVAL_MS: "0",
  }))
    vi.stubEnv(name, value);
  challenge = {
    id: challengeId,
    grant_id: "grant",
    email_normalized: "member@example.com",
    expires_at: new Date(Date.now() + 600000).toISOString(),
    consumed_at: null,
    superseded_at: null,
    failed_attempts: 0,
  };
  grant = {
    id: "10000000-0000-4000-8000-000000000002",
    product_id: "product",
    creator_id: "creator",
    buyer_email: "member@example.com",
    community_notifications_enabled: true,
  };
  post = {
    id: "10000000-0000-4000-8000-000000000003",
    product_id: "product",
    creator_id: "creator",
    moderation_status: "published",
    channel_id: "10000000-0000-4000-8000-000000000004",
  };
  channel = {
    id: post.channel_id,
    product_id: "product",
    creator_id: "creator",
    archived_at: null,
  };
  row = {
    id: "email",
    event_key: `community-email-otp:${challengeId}`,
    event_type: "community_email_otp",
    category: "transactional",
    recipient_email: "member@example.com",
    recipient_name: null,
    user_id: null,
    payload: { challengeId, codeCiphertext: "cipher" },
    attempts: 1,
  };
  mocks.eligible.mockResolvedValue(true);
  mocks.decrypt.mockResolvedValue("012345");
  mocks.from.mockImplementation((table: string) => {
    const query: any = {
      select: () => query,
      is: () => query,
      eq: () => query,
      update: (patch: any) => {
        Object.assign(row, patch);
        return query;
      },
      maybeSingle: async () => ({
        data:
          table === "commerce_community_email_challenges"
            ? challenge
            : table === "commerce_community_posts"
              ? post
              : table === "commerce_community_channels"
                ? channel
                : grant,
        error: null,
      }),
      then: (resolve: any) => resolve({ error: null }),
    };
    return query;
  });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === "claim_email_outbox" ? [row] : { allowed: true },
    error: null,
  }));
  mocks.fetch.mockResolvedValue(
    new Response(JSON.stringify({ id: "provider-email" }), { status: 200 }),
  );
  vi.stubGlobal("fetch", mocks.fetch);
});

describe("queued community update privacy", () => {
  beforeEach(() => {
    row.event_type = "community_update";
    row.event_key = `community-update:${post.id}:${grant.id}`;
    row.payload = {
      preview: "Secret member-only post text",
      accessUrl: "https://example.com/library",
    };
  });
  it("renders a generic sign-in notification without the private queued preview", async () => {
    expect((await processEmailOutbox()).sent).toBe(1);
    const sent = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(sent.text).not.toContain("Secret member-only post text");
    expect(sent.text).toContain("Sign in");
  });
  it.each([
    "ineligible",
    "opt_out",
    "email_changed",
    "hidden",
    "archived",
    "foreign_post",
    "foreign_channel",
    "missing_post",
  ])("suppresses updates after %s", async (reason) => {
    if (reason === "ineligible") mocks.eligible.mockResolvedValue(false);
    if (reason === "opt_out") grant.community_notifications_enabled = false;
    if (reason === "email_changed") grant.buyer_email = "other@example.com";
    if (reason === "hidden") post.moderation_status = "hidden";
    if (reason === "archived") channel.archived_at = new Date().toISOString();
    if (reason === "foreign_post") post.product_id = "other";
    if (reason === "foreign_channel") channel.creator_id = "other";
    if (reason === "missing_post") post = null;
    expect((await processEmailOutbox()).sent).toBe(0);
    expect(row.status).toBe("suppressed");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.some(([name]) => name === "reserve_email_send")).toBe(false);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("community verification mail", () => {
  it("renders the six-digit code without a bearer capability", () => {
    const rendered = renderBentoEmail({
      eventType: "community_email_otp" as BentoEmailEvent,
      category: "transactional",
      payload: { code: "012345" },
      appUrl: "https://example.com",
    });
    expect(rendered.subject).toContain("verification code");
    expect(rendered.text).toContain("012345");
    expect(rendered.text).toContain("10 minutes");
    expect(rendered.text).not.toContain("/access/");
  });
  it("sends live codes only through the shared transactional reservation", async () => {
    expect((await processEmailOutbox()).sent).toBe(1);
    expect(mocks.rpc).toHaveBeenCalledWith("reserve_email_send", { p_category: "transactional" });
    const sent = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(sent.text).toContain("012345");
    expect(sent.text).not.toContain("cipher");
  });
  it.each([
    "expired",
    "consumed",
    "superseded",
    "exhausted",
    "wrong_recipient",
    "missing",
    "ineligible",
  ])("suppresses %s challenges before any paid attempt", async (reason) => {
    if (reason === "expired") challenge.expires_at = "2000-01-01T00:00:00Z";
    if (reason === "consumed") challenge.consumed_at = new Date().toISOString();
    if (reason === "superseded") challenge.superseded_at = new Date().toISOString();
    if (reason === "exhausted") challenge.failed_attempts = 5;
    if (reason === "wrong_recipient") challenge.email_normalized = "other@example.com";
    if (reason === "missing") challenge = null;
    if (reason === "ineligible") mocks.eligible.mockResolvedValue(false);
    expect((await processEmailOutbox()).sent).toBe(0);
    expect(row.status).toBe("suppressed");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.some(([name]) => name === "reserve_email_send")).toBe(false);
  });
  it("puts short-lived verification codes before other transactions", () => {
    const rows = [
      { category: "marketing", event_type: "creator_campaign" },
      { category: "transactional", event_type: "buyer_receipt" },
      { category: "transactional", event_type: "community_email_otp" },
    ];
    expect(rows.sort(compareEmailDeliveryPriority).map((item) => item.event_type)).toEqual([
      "community_email_otp",
      "buyer_receipt",
      "creator_campaign",
    ]);
  });
});

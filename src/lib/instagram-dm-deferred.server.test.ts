import { afterEach, describe, expect, it, vi } from "vitest";
import { instagramDmDeferralExpiry } from "./instagram-dm-deferred.server";
import { instagramDmLimitInputSchema } from "./instagram-dm-limits";
import type { InstagramWebhookEvent } from "./instagram-auto-dm";

afterEach(() => vi.useRealTimers());
describe("Deferred Instagram delivery boundaries", () => {
  it("preserves the original permitted window and refuses unknown/live timestamps", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const event = {
      eventType: "message",
      eventContext: "dm",
      occurredAt: "2026-12-01T10:00:00Z",
    } as InstagramWebhookEvent;
    expect(instagramDmDeferralExpiry(event)).toBe("2026-12-02T10:00:00.000Z");
    expect(
      instagramDmDeferralExpiry({ ...event, eventType: "comment", eventContext: "comment" }),
    ).toBe("2026-12-08T10:00:00.000Z");
    expect(instagramDmDeferralExpiry({ ...event, occurredAt: null })).toBeNull();
    expect(instagramDmDeferralExpiry({ ...event, eventContext: "live_comment" })).toBeNull();
  });
  it("rejects invalid limits and caller-supplied ownership", () => {
    const base = { connectionId: crypto.randomUUID(), hourlyLimit: 20 };
    expect(instagramDmLimitInputSchema.parse(base)).toEqual(base);
    for (const limit of [0, 1, 2.5, 251, Infinity])
      expect(instagramDmLimitInputSchema.safeParse({ ...base, hourlyLimit: limit }).success).toBe(
        false,
      );
    expect(
      instagramDmLimitInputSchema.safeParse({ ...base, userId: crypto.randomUUID() }).success,
    ).toBe(false);
  });
});

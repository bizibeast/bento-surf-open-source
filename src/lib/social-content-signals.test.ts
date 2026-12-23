import { describe, expect, it } from "vitest";
import type { SocialContentInsight } from "./social-content-insights.server";
import { contentSignals, observedPostingDays, publishingRhythm } from "./social-content-signals";
const now = new Date("2026-12-10T12:00:00Z");
const post = (id: number, patch: Partial<SocialContentInsight> = {}): SocialContentInsight => ({
  connectionId: "one",
  provider: "instagram",
  remotePostId: String(id),
  remotePostUrl: null,
  contentType: id < 3 ? "carousel" : "video",
  caption: "My story",
  thumbnailUrl: null,
  publishedAt: "2026-12-01T10:00:00Z",
  fetchedAt: now.toISOString(),
  views: id < 3 ? 1000 : 100,
  impressions: null,
  reach: null,
  engagements: null,
  likes: null,
  comments: null,
  shares: null,
  saves: null,
  ...patch,
});
const cohort = () => Array.from({ length: 6 }, (_, i) => post(i));
describe("observed content signals", () => {
  it("backs both panels with same-account medians and separate evidence", () => {
    const signals = contentSignals(cohort(), now);
    expect(signals).toHaveLength(2);
    expect(signals[0]).toMatchObject({
      title: "Carousels",
      direction: "working",
      median: 1000,
      baseline: 100,
      count: 3,
      comparisonCount: 3,
      metric: "views",
    });
    expect(signals[1]).toMatchObject({ direction: "not_working", median: 100, baseline: 1000 });
  });
  it("does not compare accounts, double-count copies or use fresh posts", () => {
    expect(
      contentSignals(
        cohort().map((p, i) => ({ ...p, connectionId: i < 3 ? "one" : "two" })),
        now,
      ),
    ).toEqual([]);
    expect(contentSignals([...cohort().slice(0, 3), ...cohort().slice(0, 3)], now)).toEqual([]);
    expect(
      contentSignals(
        cohort().map((p) => ({ ...p, publishedAt: now.toISOString() })),
        now,
      ),
    ).toEqual([]);
  });
  it("does not treat missing, invalid, zero baselines or small samples as proof", () => {
    for (const views of [null, NaN, -1, 0])
      expect(
        contentSignals(
          cohort().map((p) => ({ ...p, views })),
          now,
        ),
      ).toEqual([]);
    expect(contentSignals(cohort().slice(0, 5), now)).toEqual([]);
    expect(
      contentSignals(
        cohort().map((p) => ({ ...p, views: 120 })),
        now,
      ),
    ).toEqual([]);
  });
  it("uses an available comparable metric without mixing it with views", () => {
    const signals = contentSignals(
      cohort().map((p) => ({ ...p, views: null, impressions: p.views })),
      now,
    );
    expect(signals[0].metric).toBe("impressions");
    expect(signals[0].median).toBe(1000);
  });
  it("does not let one extreme post replace repeated evidence", () => {
    const data = cohort();
    data[0].views = 1_000_000;
    data[1].views = 100;
    data[2].views = 100;
    expect(contentSignals(data, now)).toEqual([]);
  });
  it("requires two sampled weekdays before calling a best day", () => {
    expect(observedPostingDays(cohort(), now)?.best).toBeNull();
    const data = cohort().map((p, i) => ({
      ...p,
      publishedAt: i < 3 ? "2026-12-01T10:00:00Z" : "2026-12-02T10:00:00Z",
    }));
    expect(observedPostingDays(data, now)?.best).toMatchObject({ day: 2, median: 1000, count: 3 });
  });
  it("counts unique UTC posting days without future or out-of-window posts", () => {
    const data = [
      post(1),
      post(2),
      post(3, { publishedAt: "2026-12-10T08:00:00Z" }),
      post(4, { publishedAt: "2026-12-11T08:00:00Z" }),
      post(5, { publishedAt: "2026-10-01T08:00:00Z" }),
    ];
    expect(publishingRhythm(data, now)).toMatchObject({ activeDays: 2, activeWeeks: 2 });
  });
});

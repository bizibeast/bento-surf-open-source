import { expect, it } from "vitest";
import { instagramVideoSummary } from "./instagram-video-insights";
import { bestSocialContent } from "./social-insights-dashboard";
import type { SocialContentInsight } from "./social-content-insights.server";

const video = (overrides: Partial<SocialContentInsight> = {}) =>
  ({
    provider: "instagram",
    contentType: "video",
    views: 100,
    engagements: 10,
    publishedAt: "2026-12-08T00:00:00Z",
    detailMetrics: { watchSeconds: 200, averageWatchSeconds: 4.5, skipRate: 10 },
    ...overrides,
  }) as SocialContentInsight;

it("summarizes only Instagram videos, preserves zeros, and labels coverage through missing metrics", () => {
  const result = instagramVideoSummary([
    video(),
    video({ detailMetrics: { watchSeconds: 0, averageWatchSeconds: 0, skipRate: 0 } }),
    video({ views: null, engagements: null, detailMetrics: {} }),
    video({ provider: "youtube" }),
    video({ contentType: "image" }),
  ]);
  expect(result.count).toBe(3);
  expect(result.views).toEqual({ value: 200, count: 2 });
  expect(result.watchSeconds).toEqual({ value: 200, count: 2 });
  expect(result.averageWatchSeconds).toEqual({ value: 2.25, count: 2 });
  expect(result.skipRate).toEqual({ value: 5, count: 2 });
  expect(instagramVideoSummary([video({ detailMetrics: {} })]).skipRate).toEqual({
    value: undefined,
    count: 0,
  });
});

it("ranks lower skip rates first and keeps unavailable rates last", () => {
  const low = video({ remotePostId: "low", detailMetrics: { skipRate: 0 } });
  const high = video({ remotePostId: "high", detailMetrics: { skipRate: 60 } });
  const missing = video({ remotePostId: "missing", detailMetrics: {} });
  expect(
    bestSocialContent([missing, high, low], Infinity, "skipRate").map((post) => post.remotePostId),
  ).toEqual(["low", "high", "missing"]);
});

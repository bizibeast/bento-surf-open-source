import { describe, expect, it } from "vitest";
import {
  contentFormatReport,
  contentPerformanceReport,
  profileHistorySeries,
} from "./social-insights-report";
import type {
  SocialAnalyticsAccount,
  SocialAnalyticsHistoryPoint,
} from "./social-analytics.functions";
import type { SocialContentInsight } from "./social-content-insights.server";

const now = new Date("2026-12-09T12:00:00Z");
const account = (connectionId = "ig"): SocialAnalyticsAccount => ({
  connectionId,
  provider: "instagram",
  handle: "creator",
  displayName: "Creator",
  avatarUrl: null,
  followers: 1000,
  following: 10,
  posts: 30,
  views: 99999,
  reach: 1000,
  engagements: 1000,
  status: "available",
  note: null,
  fetchedAt: now.toISOString(),
  refreshing: false,
  refreshStartedAt: null,
});
const post = (
  publishedAt: string,
  overrides: Partial<SocialContentInsight> = {},
): SocialContentInsight => ({
  connectionId: "ig",
  provider: "instagram",
  remotePostId: publishedAt,
  remotePostUrl: null,
  contentType: "video",
  caption: null,
  thumbnailUrl: null,
  publishedAt,
  views: 100,
  impressions: null,
  reach: 80,
  engagements: 10,
  likes: 8,
  comments: 2,
  shares: 0,
  saves: null,
  fetchedAt: now.toISOString(),
  ...overrides,
});

describe("visual Insights reporting", () => {
  it("does not dilute format averages with missing metrics or inflate engagement rates with unmatched posts", () => {
    const format = contentFormatReport([
      post("2026-12-08T00:00:00Z", { views: 100, engagements: 10 }),
      post("2026-12-07T00:00:00Z", { views: null, engagements: 1000 }),
      post("2026-12-06T00:00:00Z", { views: 300, engagements: null }),
    ])[0];
    expect(format).toEqual({
      type: "video",
      posts: 3,
      reported: 2,
      averageExposure: 200,
      engagementRate: 10,
    });
  });
  it("changes totals and charts together for 7, 30, 90 and all time, with account isolation", () => {
    const content = [
      post("2026-12-09T00:00:00Z"),
      post("2026-12-03T00:00:00Z"),
      post("2026-11-15T12:00:00Z"),
      post("2026-10-15T12:00:00Z"),
      post("2024-01-01T12:00:00Z"),
      post("2026-12-09T10:00:00Z", { connectionId: "foreign", views: 100000 }),
      post("2026-12-10T00:00:00Z"),
    ];
    for (const [range, count] of [
      [7, 2],
      [30, 3],
      [90, 4],
      ["all", 5],
    ] as const) {
      const report = contentPerformanceReport([account()], content, range, now);
      expect(report.totals).toEqual({
        exposure: count * 100,
        engagements: count * 10,
        posts: count,
      });
      expect(report.points.reduce((sum, point) => sum + (point.exposure || 0), 0)).toBe(
        count * 100,
      );
      expect(report.points.reduce((sum, point) => sum + (point.posts || 0), 0)).toBe(count);
      expect(report.points.length).toBeLessThanOrEqual(90);
    }
    expect(contentPerformanceReport([account()], content, "all", now).points[0].date).toBe(
      "2024-01-01",
    );
  });

  it("combines X impressions with other-platform views once per post", () => {
    const content = [
      post("2026-12-08T10:00:00Z", { views: 200, impressions: 500 }),
      post("2026-12-08T11:00:00Z", {
        connectionId: "x",
        provider: "twitter",
        views: null,
        impressions: 300,
      }),
    ];
    const all = contentPerformanceReport([account(), account("x")], content, 7, now);
    expect(all.totals.exposure).toBe(500);
    expect(all.exposureLabel).toBe("Views / impressions");
    expect(contentPerformanceReport([account("x")], content, 7, now).totals.exposure).toBe(300);
  });

  it("keeps missing metrics distinct from reported zero and empty periods", () => {
    const unknown = contentPerformanceReport(
      [account()],
      [post("2026-12-08T00:00:00Z", { views: null, engagements: null })],
      7,
      now,
    );
    expect(unknown.totals.exposure).toBeNull();
    expect(unknown.points.find((point) => point.date === "2026-12-08")?.exposure).toBeNull();
    expect(unknown.points.at(-1)?.exposure).toBe(0);
    expect(contentPerformanceReport([account()], [], 7, now).totals.exposure).toBeNull();
    expect(
      contentPerformanceReport([account()], [], 7, now).points.every(
        (point) => point.posts === null,
      ),
    ).toBe(true);
    expect(
      contentPerformanceReport([account()], [post("2026-12-08T00:00:00Z", { views: 0 })], 7, now)
        .totals.exposure,
    ).toBe(0);
    expect(
      contentPerformanceReport([account()], [post("2026-10-08T00:00:00Z")], 7, now).totals,
    ).toEqual({ exposure: 0, engagements: 0, posts: 0 });
  });

  it("plots only native daily data, retains zeros and gaps, and deduplicates by latest UTC observation", () => {
    const history = (
      capturedAt: string,
      views: number | null,
      connectionId = "ig",
    ): SocialAnalyticsHistoryPoint => ({
      connectionId,
      capturedAt,
      status: "available",
      views,
      followers: null,
      posts: null,
      reach: null,
      engagements: null,
    });
    const series = profileHistorySeries(
      [
        history("2026-12-08T18:00:00Z", 0),
        history("2026-12-08T10:00:00Z", 999),
        history("2026-12-07T10:00:00Z", null),
        history("2026-11-01T10:00:00Z", 100),
        history("2026-12-09T10:00:00Z", 9999, "other"),
        history("2026-12-10T10:00:00Z", 50),
      ],
      "ig",
      "views",
      7,
      now,
    );
    expect(series).toHaveLength(7);
    expect(series.find((point) => point.date === "2026-12-08")?.value).toBe(0);
    expect(series.filter((point) => point.value !== null)).toHaveLength(1);
    expect(series.at(-1)?.value).toBeNull();
  });
});

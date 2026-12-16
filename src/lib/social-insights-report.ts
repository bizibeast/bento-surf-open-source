import type {
  SocialAnalyticsAccount,
  SocialAnalyticsHistoryPoint,
} from "./social-analytics.functions";
import type { SocialContentInsight } from "./social-content-insights.server";
import { socialContentForRange } from "./social-insights-dashboard";
import { socialInsightsCutoff, type SocialInsightsRange } from "./social-insights-metrics";

const DAY = 86_400_000;
export type ContentChartMetric = "exposure" | "engagements" | "posts";
export type ContentChartPoint = {
  date: string;
  exposure: number | null;
  engagements: number | null;
  posts: number | null;
};

export function contentFormatReport(content: SocialContentInsight[]) {
  const groups = new Map<string, SocialContentInsight[]>();
  for (const post of content) {
    const group = groups.get(post.contentType) || [];
    group.push(post);
    groups.set(post.contentType, group);
  }
  return [...groups]
    .map(([type, posts]) => {
      const values = posts.flatMap((post) => post.views ?? post.impressions ?? []);
      const paired = posts.filter(
        (post) => (post.views ?? post.impressions) != null && post.engagements != null,
      );
      const exposure = paired.reduce((sum, post) => sum + (post.views ?? post.impressions ?? 0), 0);
      return {
        type,
        posts: posts.length,
        reported: values.length,
        averageExposure: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
        engagementRate:
          exposure > 0
            ? (paired.reduce((sum, post) => sum + post.engagements!, 0) / exposure) * 100
            : null,
      };
    })
    .sort((a, b) => (b.averageExposure ?? -1) - (a.averageExposure ?? -1));
}

export function insightNumber(value: number | null | undefined) {
  if (value == null) return "No data";
  return new Intl.NumberFormat("en", {
    notation: Math.abs(value) >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(value) >= 10_000 ? 1 : 0,
  }).format(value);
}

export function insightDuration(seconds: number | null | undefined) {
  if (seconds == null) return "No data";
  if (seconds < 60) return `${Number(seconds.toFixed(1))}s`;
  if (seconds < 3600) return `${Number((seconds / 60).toFixed(1))} min`;
  return `${Number((seconds / 3600).toFixed(1))} hr`;
}

export function insightDate(value: string) {
  return new Date(value).toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function insightRangeLabel(range: SocialInsightsRange, now: Date) {
  return range === "all"
    ? "All imported history"
    : `${insightDate(new Date(socialInsightsCutoff(range, now)).toISOString())} – ${insightDate(now.toISOString())}, ${now.getUTCFullYear()} · UTC`;
}

/** One consistent publication cohort for totals, charts, formats and post rankings. */
export function contentPerformanceReport(
  accounts: SocialAnalyticsAccount[],
  content: SocialContentInsight[],
  range: SocialInsightsRange,
  now: Date,
) {
  const ids = new Set(accounts.map((account) => account.connectionId));
  const scoped = content.filter((post) => ids.has(post.connectionId));
  const posts = socialContentForRange(scoped, range, now);
  const exposure = (post: SocialContentInsight) => post.views ?? post.impressions;
  const usesViews = posts.some((post) => post.views != null);
  const usesImpressions = posts.some((post) => post.views == null && post.impressions != null);
  const exposureLabel =
    usesViews && usesImpressions
      ? "Views / impressions"
      : usesImpressions
        ? "Impressions"
        : "Views";
  const known = scoped.length > 0 || accounts.every((account) => account.posts === 0);
  const sum = (values: Array<number | null>) => {
    const reported = values.filter(
      (value): value is number => value != null && Number.isFinite(value),
    );
    return reported.length
      ? reported.reduce((a, b) => a + b, 0)
      : posts.length === 0 && known
        ? 0
        : null;
  };
  const end = new Date(now);
  end.setUTCHours(0, 0, 0, 0);
  // All time really includes every imported post, rather than silently plotting only a year.
  const start =
    range === "all"
      ? Math.min(
          end.getTime(),
          ...posts.map((post) => Math.floor(Date.parse(post.publishedAt) / DAY) * DAY),
        )
      : socialInsightsCutoff(range, now);
  const days = Math.round((end.getTime() - start) / DAY) + 1;
  // Bound chart density while preserving every observation and the exact totals.
  const bucketDays = Math.max(1, Math.ceil(days / 90));
  const buckets = new Map<number, SocialContentInsight[]>();
  for (const post of posts) {
    const index = Math.floor((Date.parse(post.publishedAt) - start) / (DAY * bucketDays));
    const group = buckets.get(index) || [];
    group.push(post);
    buckets.set(index, group);
  }
  const points: ContentChartPoint[] = Array.from(
    { length: Math.ceil(days / bucketDays) },
    (_, index) => {
      const group = buckets.get(index) || [];
      const total = (values: Array<number | null>) => {
        const numbers = values.filter((value): value is number => value != null);
        return numbers.length
          ? numbers.reduce((a, b) => a + b, 0)
          : group.length || !known
            ? null
            : 0;
      };
      return {
        date: new Date(start + index * bucketDays * DAY).toISOString().slice(0, 10),
        exposure: total(group.map(exposure)),
        engagements: total(group.map((post) => post.engagements)),
        posts: known ? group.length : null,
      };
    },
  );
  return {
    posts,
    points,
    bucketDays,
    exposureLabel,
    totals: {
      exposure: sum(posts.map(exposure)),
      engagements: sum(posts.map((post) => post.engagements)),
      posts: known ? posts.length : null,
    },
    exposureCoverage: posts.filter((post) => exposure(post) != null).length,
    engagementCoverage: posts.filter((post) => post.engagements != null).length,
  };
}

/** Provider daily values only. Unknown days remain gaps, never lifetime post totals. */
export function profileHistorySeries(
  history: SocialAnalyticsHistoryPoint[],
  connectionId: string,
  metric: "views" | "reach" | "engagements" | "followers",
  range: SocialInsightsRange,
  now: Date,
) {
  const cutoff = socialInsightsCutoff(range, now);
  const scoped = history.filter(
    (point) =>
      point.connectionId === connectionId &&
      point[metric] != null &&
      Date.parse(point.capturedAt) >= cutoff &&
      Date.parse(point.capturedAt) <= now.getTime(),
  );
  const byDay = new Map<string, { date: string; value: number; timestamp: number }>();
  for (const point of scoped) {
    const date = new Date(point.capturedAt).toISOString().slice(0, 10);
    const timestamp = Date.parse(point.capturedAt);
    if (!byDay.has(date) || byDay.get(date)!.timestamp < timestamp)
      byDay.set(date, { date, value: point[metric]!, timestamp });
  }
  if (!byDay.size) return [];
  const start =
    range === "all"
      ? Math.min(...[...byDay.values()].map((point) => Date.parse(point.date)))
      : cutoff;
  const end = Math.floor(now.getTime() / DAY) * DAY;
  return Array.from({ length: Math.floor((end - start) / DAY) + 1 }, (_, index) => {
    const date = new Date(start + index * DAY).toISOString().slice(0, 10);
    return { date, value: byDay.get(date)?.value ?? null };
  });
}

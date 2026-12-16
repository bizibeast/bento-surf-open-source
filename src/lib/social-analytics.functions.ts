import { fetchTwitterApiIoProfile, twitterApiIoEnabled } from "./twitterapi-io.server";
import {
  reserveXAnalyticsRead,
  xAnalyticsReadsEnabled,
  ProviderBudgetError,
  withProviderBudgetWorkspace,
} from "./provider-budget.server";
/* eslint-disable @typescript-eslint/no-explicit-any -- Provider payloads are normalized at this boundary. */
import { createServerFn } from "@tanstack/react-start";
import { setSystemPageVisibility } from "./pages.functions";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { publicProfileUrl } from "./application-urls";
import {
  buildInstagramInsightsUrl,
  instagramInsightsResponseSchema,
  normalizeInstagramInsights,
} from "./instagram-insights";
import { getPlan } from "./plan.server";
import { planHasEntitlement } from "./plans";
import { enforceRequestRateLimit, readResponseText } from "./request-security.server";
import { socialApiErrorMessage, socialApiPayloadHasError } from "./social-provider-response";
import {
  buildYouTubeChannelUrl,
  fetchSocialContentInsightsPage,
  fetchTikTokInsightCovers,
  type SocialContentInsight,
} from "./social-content-insights.server";
import { accessTokenForConnection, ProviderError } from "./social-publisher.server";
import {
  SOCIAL_CONNECTION_COLUMNS,
  SOCIAL_CONNECTION_LIST_LIMIT,
  SOCIAL_INSIGHT_COLUMNS,
} from "./large-table-columns";
import {
  socialDetailMetrics,
  type SocialAccountPeriods,
  type SocialDetailMetric,
  type SocialDetailMetrics,
} from "./social-insights-metrics";
import type { SocialProvider } from "./social-scheduler";
import { contentMediaSources } from "./content-media";
import { hasInstagramInsights, instagramGraphHost } from "./instagram-profile-insights";
import { fetchInstagramProfileMetrics } from "./instagram-profile-insights.server";
import { nextLocalRefreshAt } from "./timezones";
import {
  durableSocialInsightThumbnailUrl,
  isStoredSocialInsightThumbnailUrl,
} from "./social-insight-thumbnail.server";

export const SOCIAL_INSIGHTS_LEASE_MS = 15 * 60_000;
export const SOCIAL_INSIGHTS_REFRESH_INTERVAL_MS = 24 * 60 * 60_000;
export const SOCIAL_INSIGHTS_DISPLAY_PERIODS = [30, 90, 365] as const;
export type SocialInsightsDisplayPeriodDays = (typeof SOCIAL_INSIGHTS_DISPLAY_PERIODS)[number];

export function normalizeSocialInsightsDisplayPeriod(
  value: unknown,
): SocialInsightsDisplayPeriodDays {
  return SOCIAL_INSIGHTS_DISPLAY_PERIODS.includes(value as SocialInsightsDisplayPeriodDays)
    ? (value as SocialInsightsDisplayPeriodDays)
    : 30;
}

export function socialInsightsDisplayPeriodLabel(value: unknown) {
  const days = normalizeSocialInsightsDisplayPeriod(value);
  return days === 365 ? "Last year" : `Last ${days} days`;
}

export type SocialAnalyticsAccount = {
  connectionId: string;
  periodMetrics?: SocialAccountPeriods;
  provider: SocialProvider;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  followers: number | null;
  following: number | null;
  posts: number | null;
  views: number | null;
  reach: number | null;
  engagements: number | null;
  status: "available" | "partial" | "unavailable" | "error";
  note: string | null;
  fetchedAt: string;
  lastUpdatedAt?: string;
  nextRefreshAt?: string | null;
  initialImportActive?: boolean;
  archivePending?: boolean;
  refreshPaused?: boolean;
  refreshing: boolean;
  refreshStartedAt: string | null;
};

export type SocialInsightsBackfillMessage = {
  kind: "social_insights_backfill";
  userId: string;
  connectionId: string;
  jobId?: string;
  stage?: "account" | "content";
  cursor?: string | null;
  startedAt?: string;
};

export type NormalizedSocialInsightsBackfillMessage = SocialInsightsBackfillMessage & {
  jobId: string;
  stage: "account" | "content";
  cursor: string | null;
  startedAt: string;
};

type SocialInsightsSnapshotLease = {
  connection_id: string;
  fetched_at?: string | null;
  refresh_job_id?: string | null;
  refresh_stage?: "account" | "content" | null;
  refresh_cursor?: string | null;
  refresh_processing_at?: string | null;
  refresh_started_at?: string | null;
  history_imported_at?: string | null;
};

type SocialInsightsCheckpoint = {
  refresh_job_id?: string | null;
  refresh_stage?: string | null;
  refresh_cursor?: string | null;
};

// Cloudflare `max_retries: 5` means one initial delivery plus five retries.
const SOCIAL_INSIGHTS_MAX_DELIVERY_ATTEMPTS = 6;

export function normalizeSocialInsightsBackfillMessage(
  message: SocialInsightsBackfillMessage,
  now = new Date(),
  createJobId: () => string = () => crypto.randomUUID(),
): NormalizedSocialInsightsBackfillMessage {
  const startedAt =
    message.startedAt && Number.isFinite(Date.parse(message.startedAt))
      ? new Date(message.startedAt).toISOString()
      : now.toISOString();
  return {
    ...message,
    jobId: message.jobId || createJobId(),
    stage: message.stage === "content" ? "content" : "account",
    cursor: typeof message.cursor === "string" && message.cursor ? message.cursor : null,
    startedAt,
  };
}

export function socialInsightsLeaseIsActive(
  snapshot: Pick<SocialInsightsSnapshotLease, "refresh_started_at"> | null | undefined,
  now = new Date(),
) {
  const started = snapshot?.refresh_started_at
    ? Date.parse(snapshot.refresh_started_at)
    : Number.NaN;
  return Number.isFinite(started) && started > now.getTime() - SOCIAL_INSIGHTS_LEASE_MS;
}

export function socialInsightsCheckpointMatches(
  checkpoint: SocialInsightsCheckpoint,
  message: NormalizedSocialInsightsBackfillMessage,
) {
  return (
    checkpoint.refresh_job_id === message.jobId &&
    checkpoint.refresh_stage === message.stage &&
    (checkpoint.refresh_cursor || null) === message.cursor
  );
}

export function isSocialInsightsCapabilityError(error: unknown) {
  return (
    error instanceof ProviderError &&
    !error.retryable &&
    error.code !== "connection_unavailable" &&
    (error.status === 400 || error.status === 403 || error.status === 404)
  );
}

export function socialInsightsDeliveryDisposition(error: unknown, attempts: number) {
  if (error instanceof ProviderBudgetError || (error instanceof ProviderError && !error.retryable))
    return "fail" as const;
  return attempts < SOCIAL_INSIGHTS_MAX_DELIVERY_ATTEMPTS
    ? ("retry" as const)
    : ("dead_letter" as const);
}

export function socialInsightsBackfillTargets<T extends { id: string }>(
  connections: T[],
  snapshots: SocialInsightsSnapshotLease[],
  { force, now = new Date() }: { force: boolean; now?: Date },
) {
  const byConnection = new Map(snapshots.map((snapshot) => [snapshot.connection_id, snapshot]));
  return connections.filter((connection) => {
    const snapshot = byConnection.get(connection.id);
    if (socialInsightsLeaseIsActive(snapshot, now)) return false;
    if (snapshot?.refresh_started_at) return true;
    const fetchedAt = Date.parse(snapshot?.fetched_at || "");
    return (
      (force && fetchedAt <= now.getTime() - 60 * 60_000) ||
      !snapshot?.history_imported_at ||
      !Number.isFinite(fetchedAt) ||
      fetchedAt <= now.getTime() - SOCIAL_INSIGHTS_REFRESH_INTERVAL_MS
    );
  });
}

export function socialInsightsBackfillMessages(
  userId: string,
  connections: Array<{ id: string }>,
  now = new Date(),
  createJobId: () => string = () => crypto.randomUUID(),
): NormalizedSocialInsightsBackfillMessage[] {
  const startedAt = now.toISOString();
  return connections.map((connection) => ({
    kind: "social_insights_backfill",
    userId,
    connectionId: connection.id,
    jobId: createJobId(),
    stage: "account",
    cursor: null,
    startedAt,
  }));
}

export type SocialAnalyticsHistoryPoint = Pick<
  SocialAnalyticsAccount,
  "connectionId" | "followers" | "posts" | "views" | "reach" | "engagements" | "status"
> & {
  capturedAt: string;
  detailMetrics?: SocialDetailMetrics;
};

type ProviderAnalytics = Pick<
  SocialAnalyticsAccount,
  "followers" | "following" | "posts" | "views" | "reach" | "engagements" | "status" | "note"
>;

const FACEBOOK_PAGE_INSIGHT_METRICS = [
  "page_media_view",
  "page_total_media_view_unique",
  "page_post_engagements",
] as const;
const FACEBOOK_PAGE_DETAIL_METRICS = {
  page_follows: "followers",
  page_daily_follows_unique: "follows",
  page_daily_unfollows_unique: "unfollows",
  page_total_actions: "clicks",
} as const;
const LINKEDIN_DAILY_METRICS = ["IMPRESSION", "REACTION", "COMMENT", "RESHARE"] as const;
type LinkedInDailyMetric = (typeof LINKEDIN_DAILY_METRICS)[number];

export function socialAnalyticsNumber(...values: unknown[]) {
  for (const value of values) {
    if (typeof value !== "number" && typeof value !== "string") continue;
    const parsed = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.trunc(parsed);
  }
  return null;
}

export function buildFacebookPageInsightsUrl(pageId: string, apiVersion = "v25.0") {
  const url = new URL(
    `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(pageId)}/insights`,
  );
  url.searchParams.set("metric", FACEBOOK_PAGE_INSIGHT_METRICS.join(","));
  url.searchParams.set("period", "days_28");
  return url;
}

export function buildFacebookPageHistoryUrl(
  pageId: string,
  start: Date,
  end: Date,
  apiVersion = "v25.0",
) {
  const url = new URL(
    `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(pageId)}/insights`,
  );
  url.searchParams.set("metric", FACEBOOK_PAGE_INSIGHT_METRICS.join(","));
  url.searchParams.set("period", "day");
  url.searchParams.set("since", String(Math.floor(start.getTime() / 1_000)));
  url.searchParams.set("until", String(Math.floor(end.getTime() / 1_000)));
  return url;
}

export function normalizeFacebookPageInsights(payload: unknown) {
  const rows =
    payload && typeof payload === "object" && Array.isArray((payload as any).data)
      ? (payload as any).data
      : [];
  const metrics = new Map(
    rows.map((metric: any) => [
      metric?.name,
      metric?.total_value?.value ??
        (Array.isArray(metric?.values) ? metric.values.at(-1)?.value : undefined),
    ]),
  );
  return {
    views: socialAnalyticsNumber(metrics.get("page_media_view")),
    reach: socialAnalyticsNumber(metrics.get("page_total_media_view_unique")),
    engagements: socialAnalyticsNumber(metrics.get("page_post_engagements")),
  };
}

type DailyPerformancePoint = {
  capturedAt: string;
  detailMetrics?: SocialDetailMetrics;
  followers?: number | null;
  views: number | null;
  reach: number | null;
  engagements: number | null;
};

const META_DAILY_METRIC_KIND: Record<string, "followers" | "views" | "reach" | "engagements"> = {
  follower_count: "followers",
  views: "views",
  page_media_view: "views",
  reach: "reach",
  page_total_media_view_unique: "reach",
  accounts_engaged: "engagements",
  total_interactions: "engagements",
  page_post_engagements: "engagements",
  likes: "engagements",
  replies: "engagements",
  reposts: "engagements",
  quotes: "engagements",
};

// Meta exposes reach as a time series. Views and total_interactions are totals,
// so requesting them as time_series makes the entire historical request invalid.
export const INSTAGRAM_DAILY_INSIGHT_METRICS = ["reach"] as const;

export function normalizeMetaDailyHistory(payload: any): DailyPerformancePoint[] {
  const byDate = new Map<string, DailyPerformancePoint>();
  for (const metric of Array.isArray(payload?.data) ? payload.data : []) {
    const name = String(metric?.name || "");
    const detail = FACEBOOK_PAGE_DETAIL_METRICS[name as keyof typeof FACEBOOK_PAGE_DETAIL_METRICS];
    const kind = META_DAILY_METRIC_KIND[name] || (detail === "followers" ? "followers" : undefined);
    if (!kind && !detail) continue;
    for (const value of Array.isArray(metric?.values) ? metric.values : []) {
      const intervalEnd = new Date(value?.end_time);
      if (!Number.isFinite(intervalEnd.getTime())) continue;
      intervalEnd.setUTCDate(intervalEnd.getUTCDate() - 1);
      intervalEnd.setUTCHours(0, 0, 0, 0);
      const capturedAt = intervalEnd.toISOString();
      const point = byDate.get(capturedAt) || {
        capturedAt,
        followers: null,
        views: null,
        reach: null,
        engagements: null,
      };
      const count = socialAnalyticsNumber(value?.value);
      if (kind === "engagements" && count !== null)
        point.engagements = (point.engagements || 0) + count;
      else if (kind) point[kind] = count;
      else if (detail && detail !== "followers" && count !== null)
        point.detailMetrics = { ...point.detailMetrics, [detail]: count };
      byDate.set(capturedAt, point);
    }
  }
  return [...byDate.values()].sort((left, right) =>
    left.capturedAt.localeCompare(right.capturedAt),
  );
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function buildYouTubeAnalyticsUrl(start: Date, end: Date) {
  const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  url.searchParams.set("ids", "channel==MINE");
  url.searchParams.set("startDate", isoDate(start));
  url.searchParams.set("endDate", isoDate(end));
  url.searchParams.set("dimensions", "day");
  url.searchParams.set("sort", "day");
  url.searchParams.set("maxResults", "400");
  url.searchParams.set(
    "metrics",
    "views,likes,comments,shares,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost",
  );
  return url;
}

export function normalizeYouTubeAnalyticsHistory(
  payload: any,
  currentFollowers: number | null = null,
): DailyPerformancePoint[] {
  const columns = new Map(
    (Array.isArray(payload?.columnHeaders) ? payload.columnHeaders : []).map(
      (column: any, index: number) => [column?.name, index],
    ),
  );
  const at = (row: any[], name: string) =>
    columns.has(name) ? socialAnalyticsNumber(row[columns.get(name) as number]) : null;
  const rows: any[][] = Array.isArray(payload?.rows) ? payload.rows : [];
  const points: Array<DailyPerformancePoint & { followerChange: number | null }> = rows.flatMap(
    (row: any[]) => {
      const day = columns.has("day") ? String(row[columns.get("day") as number]) : "";
      const timestamp = new Date(`${day}T00:00:00.000Z`);
      if (!day || !Number.isFinite(timestamp.getTime())) return [];
      const likes = at(row, "likes");
      const comments = at(row, "comments");
      const shares = at(row, "shares");
      const gained = at(row, "subscribersGained");
      const lost = at(row, "subscribersLost");
      return [
        {
          capturedAt: timestamp.toISOString(),
          followerChange: gained === null && lost === null ? null : (gained || 0) - (lost || 0),
          detailMetrics: socialDetailMetrics({
            likes,
            comments,
            shares,
            follows: gained,
            unfollows: lost,
            watchSeconds:
              at(row, "estimatedMinutesWatched") == null
                ? undefined
                : at(row, "estimatedMinutesWatched")! * 60,
          }),
          views: at(row, "views"),
          reach: null,
          engagements:
            likes === null && comments === null && shares === null
              ? null
              : (likes || 0) + (comments || 0) + (shares || 0),
        },
      ];
    },
  );
  const changes = points.map((point) => point.followerChange);
  let followers =
    currentFollowers === null || changes.every((change) => change === null)
      ? null
      : Math.max(
          0,
          currentFollowers - changes.reduce<number>((total, change) => total + (change || 0), 0),
        );
  return points.map(({ followerChange, ...point }) => {
    if (followers === null) return point;
    followers = Math.max(0, followers + (followerChange || 0));
    return { ...point, followers };
  });
}

function linkedInDate(date: Date) {
  return `day:${date.getUTCDate()},month:${date.getUTCMonth() + 1},year:${date.getUTCFullYear()}`;
}

function linkedInAnalyticsUrl(metric: string, aggregation: "DAILY" | "TOTAL") {
  const url = new URL("https://api.linkedin.com/rest/memberCreatorPostAnalytics");
  url.searchParams.set("q", "me");
  url.searchParams.set("queryType", metric);
  url.searchParams.set("aggregation", aggregation);
  return url;
}

export function buildLinkedInDailyAnalyticsUrl(
  metric: LinkedInDailyMetric,
  start: Date,
  end: Date,
) {
  const url = linkedInAnalyticsUrl(metric, "DAILY");
  url.searchParams.set("dateRange", `(start:(${linkedInDate(start)}),end:(${linkedInDate(end)}))`);
  return url;
}

function linkedInMetricType(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return String(Object.values(value)[0] || "");
  return "";
}

export function normalizeLinkedInDailyAnalytics(rows: any[]) {
  const byDate = new Map<
    string,
    { capturedAt: string; views: number | null; engagements: number | null }
  >();
  for (const row of rows) {
    const start = row?.dateRange?.start;
    const timestamp = Date.UTC(Number(start?.year), Number(start?.month) - 1, Number(start?.day));
    if (!Number.isFinite(timestamp)) continue;
    const capturedAt = new Date(timestamp).toISOString();
    const point = byDate.get(capturedAt) || { capturedAt, views: null, engagements: null };
    const value = socialAnalyticsNumber(row?.count);
    const metric = linkedInMetricType(row?.metricType);
    if (metric === "IMPRESSION") point.views = value;
    else if (["REACTION", "COMMENT", "RESHARE"].includes(metric) && value !== null)
      point.engagements = (point.engagements || 0) + value;
    byDate.set(capturedAt, point);
  }
  return [...byDate.values()].sort((left, right) =>
    left.capturedAt.localeCompare(right.capturedAt),
  );
}

export function summarizeSocialAnalytics(accounts: readonly SocialAnalyticsAccount[]) {
  const sum = (key: "followers" | "views" | "reach" | "engagements" | "posts") => {
    const values = accounts.flatMap((account) =>
      typeof account[key] === "number" ? [account[key]] : [],
    );
    return values.length ? values.reduce((total, value) => total + value, 0) : null;
  };
  return {
    totalFollowers: sum("followers"),
    totalViews: sum("views"),
    totalReach: sum("reach"),
    totalEngagements: sum("engagements"),
    totalPosts: sum("posts"),
    followerCoverage: accounts.filter((account) => account.followers !== null).length,
  };
}

export function socialAnalyticsAccountsForPeriod(
  accounts: readonly SocialAnalyticsAccount[],
  content: readonly SocialContentInsight[],
  periodDays: SocialInsightsDisplayPeriodDays,
  now = new Date(),
) {
  const cutoff = now.getTime() - periodDays * 24 * 60 * 60_000;
  return accounts.map((account) => {
    const imported = content.filter((item) => item.connectionId === account.connectionId);
    if (!imported.length)
      return { ...account, posts: null, views: null, reach: null, engagements: null };

    const selected = imported.filter((item) => {
      const publishedAt = Date.parse(item.publishedAt);
      return Number.isFinite(publishedAt) && publishedAt >= cutoff && publishedAt <= now.getTime();
    });
    const sum = (key: "views" | "reach" | "engagements") => {
      const values = selected.flatMap((item) => (typeof item[key] === "number" ? [item[key]] : []));
      return values.length
        ? values.reduce((total, value) => total + value, 0)
        : selected.length
          ? null
          : 0;
    };
    return {
      ...account,
      posts: selected.length,
      views: sum("views"),
      reach: sum("reach"),
      engagements: sum("engagements"),
    };
  });
}

async function providerJson(
  url: string | URL,
  token: string,
  extraHeaders: Record<string, string> = {},
) {
  await reserveXAnalyticsRead(url);
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "bento.surf-social-analytics",
      ...extraHeaders,
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await readResponseText(response, 512 * 1024);
  const payload = body ? JSON.parse(body) : {};
  if (!response.ok || socialApiPayloadHasError(payload)) {
    throw new ProviderError(
      socialApiErrorMessage(payload, "Social analytics are temporarily unavailable."),
      String(
        (typeof payload.error === "object" && payload.error?.code) ||
          (typeof payload.error === "string" ? payload.error : undefined) ||
          response.status,
      ),
      response.status === 429 || response.status >= 500,
      response.status,
    );
  }
  return payload;
}

async function fetchFacebookPageInsightMetrics(
  pageId: string,
  token: string,
  options: { period: "day" | "days_28"; start?: Date; end?: Date },
) {
  const apiVersion = process.env.META_GRAPH_API_VERSION?.trim() || "v25.0";
  const metrics =
    options.period === "day"
      ? [...FACEBOOK_PAGE_INSIGHT_METRICS, ...Object.keys(FACEBOOK_PAGE_DETAIL_METRICS)]
      : FACEBOOK_PAGE_INSIGHT_METRICS;
  const payloads = await Promise.all(
    metrics.map(async (metric) => {
      const url = new URL(
        `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(pageId)}/insights`,
      );
      url.searchParams.set("metric", metric);
      url.searchParams.set("period", options.period);
      if (options.start)
        url.searchParams.set("since", String(Math.floor(options.start.getTime() / 1_000)));
      if (options.end)
        url.searchParams.set("until", String(Math.floor(options.end.getTime() / 1_000)));
      try {
        return await providerJson(url, token);
      } catch (error) {
        if (!(error instanceof ProviderError) || error.retryable) throw error;
        return { data: [] };
      }
    }),
  );
  return {
    data: payloads.flatMap((payload) => (Array.isArray(payload.data) ? payload.data : [])),
  };
}

function unavailable(note: string): ProviderAnalytics {
  return {
    followers: null,
    following: null,
    posts: null,
    views: null,
    reach: null,
    engagements: null,
    status: "unavailable",
    note,
  };
}

function optionalProviderAnalytics(error: unknown) {
  if (!(error instanceof ProviderError) || error.retryable || error.status === 401) throw error;
  return null;
}

function linkedInHeaders() {
  return {
    "LinkedIn-Version": process.env.LINKEDIN_API_VERSION?.trim() || "202606",
    "X-Restli-Protocol-Version": "2.0.0",
    "X-RestLi-Method": "FINDER",
  };
}

async function linkedInTotalMetric(metric: string, token: string) {
  const data = await providerJson(linkedInAnalyticsUrl(metric, "TOTAL"), token, linkedInHeaders());
  return socialAnalyticsNumber(data.elements?.[0]?.count);
}

export async function fetchProviderAnalytics(
  connection: any,
  token: string,
): Promise<ProviderAnalytics> {
  const provider = connection.provider as SocialProvider;
  const scopes = new Set<string>(connection.scopes || []);

  if (provider === "instagram") {
    const profileUrl = new URL(
      `https://${instagramGraphHost(connection.scopes)}/${process.env.META_GRAPH_API_VERSION?.trim() || "v25.0"}/${encodeURIComponent(connection.provider_user_id)}`,
    );
    profileUrl.searchParams.set("fields", "followers_count,media_count");
    const [profile, insightResult] = await Promise.all([
      providerJson(profileUrl, token),
      providerJson(
        buildInstagramInsightsUrl({
          accountId: connection.provider_user_id,
          apiVersion: process.env.META_GRAPH_API_VERSION?.trim() || "v25.0",
          rangeDays: 30,
          host: instagramGraphHost(connection.scopes),
        }),
        token,
      ).catch(optionalProviderAnalytics),
    ]);
    const parsedInsights = insightResult
      ? instagramInsightsResponseSchema.safeParse(insightResult)
      : null;
    const insights = parsedInsights?.success
      ? normalizeInstagramInsights(parsedInsights.data)
      : null;
    return {
      followers: socialAnalyticsNumber(profile.followers_count),
      following: null,
      posts: socialAnalyticsNumber(profile.media_count),
      views: socialAnalyticsNumber(insights?.views),
      reach: socialAnalyticsNumber(insights?.reach),
      engagements: socialAnalyticsNumber(insights?.total_interactions),
      status: insights ? "available" : "partial",
      note: insights
        ? "Instagram account metrics include the last 30 days."
        : "Audience totals are live; Meta Insights are not available for this connection.",
    };
  }

  if (provider === "facebook") {
    const apiVersion = process.env.META_GRAPH_API_VERSION?.trim() || "v25.0";
    const profilePromise = providerJson(
      `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(connection.provider_user_id)}?fields=followers_count,fan_count`,
      token,
    );
    if (!scopes.has("read_insights")) {
      const profile = await profilePromise;
      return {
        followers: socialAnalyticsNumber(profile.followers_count, profile.fan_count),
        following: null,
        posts: null,
        views: null,
        reach: null,
        engagements: null,
        status: "partial",
        note: "Facebook Page audience is live; reconnect after Page Insights approval.",
      };
    }
    const [profile, insightResult] = await Promise.all([
      profilePromise,
      fetchFacebookPageInsightMetrics(connection.provider_user_id, token, {
        period: "days_28",
      }),
    ]);
    const insights = insightResult ? normalizeFacebookPageInsights(insightResult) : null;
    const hasInsights =
      insights && Object.values(insights).some((value) => typeof value === "number");
    return {
      followers: socialAnalyticsNumber(profile.followers_count, profile.fan_count),
      following: null,
      posts: null,
      views: insights?.views ?? null,
      reach: insights?.reach ?? null,
      engagements: insights?.engagements ?? null,
      status: hasInsights ? "available" : "partial",
      note: hasInsights
        ? "Facebook Page views, reach, and engagements include the last 28 days."
        : "Facebook Page audience is live; Page Insights are temporarily unavailable.",
    };
  }

  if (provider === "threads") {
    if (!scopes.has("threads_manage_insights")) {
      return unavailable("Reconnect after Bento receives Threads Insights approval.");
    }
    const data = await providerJson(
      `https://graph.threads.net/v1.0/${encodeURIComponent(connection.provider_user_id)}/threads_insights?metric=views,likes,replies,reposts,quotes,followers_count`,
      token,
    );
    const metrics = new Map(
      (data.data || []).map((metric: any) => [
        metric.name,
        metric.total_value?.value ?? metric.values?.at(-1)?.value,
      ]),
    );
    return {
      followers: socialAnalyticsNumber(metrics.get("followers_count")),
      following: null,
      posts: null,
      views: socialAnalyticsNumber(metrics.get("views")),
      reach: null,
      engagements: ["likes", "replies", "reposts", "quotes"].reduce(
        (total, key) => total + (socialAnalyticsNumber(metrics.get(key)) || 0),
        0,
      ),
      status: "available",
      note: "Threads account insights from Meta.",
    };
  }

  if (provider === "tiktok") {
    if (!scopes.has("user.info.stats")) {
      return unavailable("Reconnect TikTok so Bento can read profile stats (user.info.stats).");
    }
    const data = await providerJson(
      "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,follower_count,following_count,likes_count,video_count",
      token,
    );
    const user = data.data?.user || {};
    return {
      followers: socialAnalyticsNumber(user.follower_count),
      following: socialAnalyticsNumber(user.following_count),
      posts: socialAnalyticsNumber(user.video_count),
      views: null,
      reach: null,
      engagements: socialAnalyticsNumber(user.likes_count),
      status: "available",
      note: "TikTok profile totals from Login Kit user.info.stats.",
    };
  }

  if (provider === "linkedin") {
    if (!scopes.has("r_member_profileAnalytics") && !scopes.has("r_member_postAnalytics")) {
      return unavailable(
        "Reconnect LinkedIn after Bento's Member Analytics and Member Post Analytics products are approved.",
      );
    }
    const [data, views, reach, reactions, comments, reshares] = await Promise.all([
      scopes.has("r_member_profileAnalytics")
        ? providerJson(
            "https://api.linkedin.com/rest/memberFollowersCount?q=me",
            token,
            linkedInHeaders(),
          ).catch(optionalProviderAnalytics)
        : Promise.resolve(null),
      ...["IMPRESSION", "MEMBERS_REACHED", "REACTION", "COMMENT", "RESHARE"].map((metric) =>
        scopes.has("r_member_postAnalytics")
          ? linkedInTotalMetric(metric, token).catch(optionalProviderAnalytics)
          : Promise.resolve(null),
      ),
    ]);
    return {
      followers: socialAnalyticsNumber(data?.elements?.[0]?.memberFollowersCount),
      following: null,
      posts: null,
      views,
      reach,
      engagements:
        reactions === null && comments === null && reshares === null
          ? null
          : (reactions || 0) + (comments || 0) + (reshares || 0),
      status: data && views !== null ? "available" : "partial",
      note: "LinkedIn audience and lifetime member-post analytics from the official APIs.",
    };
  }

  if (provider === "twitter") {
    if (!xAnalyticsReadsEnabled())
      return unavailable(
        "Automatic paid X reads are paused by the workspace cost policy. Previously imported content remains available.",
      );
    const metrics = twitterApiIoEnabled()
      ? await fetchTwitterApiIoProfile(connection.provider_user_id)
      : (await providerJson("https://api.x.com/2/users/me?user.fields=public_metrics", token)).data
          ?.public_metrics || {};
    return {
      followers: socialAnalyticsNumber(metrics.followers_count),
      following: socialAnalyticsNumber(metrics.following_count),
      posts: socialAnalyticsNumber(metrics.tweet_count),
      views: null,
      reach: null,
      engagements: null,
      status: "partial",
      note: twitterApiIoEnabled()
        ? "X public profile totals via TwitterAPI.io. Post metrics are cached; private reach and click analytics are unavailable."
        : "X profile totals from the official API.",
    };
  }

  if (provider === "youtube") {
    const analyticsUrl = buildYouTubeAnalyticsUrl(
      new Date(Date.now() - 366 * 24 * 60 * 60_000),
      new Date(),
    );
    analyticsUrl.searchParams.delete("dimensions");
    analyticsUrl.searchParams.delete("sort");
    const [data, report] = await Promise.all([
      providerJson(buildYouTubeChannelUrl(connection.provider_user_id, "statistics"), token),
      scopes.has("https://www.googleapis.com/auth/yt-analytics.readonly")
        ? providerJson(analyticsUrl, token).catch(optionalProviderAnalytics)
        : Promise.resolve(null),
    ]);
    const statistics = data.items?.[0]?.statistics || {};
    const columns = new Map(
      (report?.columnHeaders || []).map((column: any, index: number) => [column.name, index]),
    );
    const totals = report?.rows?.[0] || [];
    const metric = (name: string) =>
      columns.has(name) ? socialAnalyticsNumber(totals[columns.get(name) as number]) : null;
    const likes = metric("likes");
    const comments = metric("comments");
    const shares = metric("shares");
    return {
      followers: statistics.hiddenSubscriberCount
        ? null
        : socialAnalyticsNumber(statistics.subscriberCount),
      following: null,
      posts: socialAnalyticsNumber(statistics.videoCount),
      views: socialAnalyticsNumber(statistics.viewCount),
      reach: null,
      engagements:
        likes === null && comments === null && shares === null
          ? null
          : (likes || 0) + (comments || 0) + (shares || 0),
      status: report ? "available" : "partial",
      note: statistics.hiddenSubscriberCount
        ? "This channel hides its subscriber count."
        : report
          ? "YouTube lifetime channel totals plus the last year of official Analytics data."
          : "Reconnect YouTube to add historical channel and per-video Analytics data.",
    };
  }

  if (provider === "reddit") {
    const data = await providerJson("https://oauth.reddit.com/api/v1/me", token, {
      "User-Agent": "web:bento.surf.social-analytics:v1.0 (by /u/bentosurf)",
    });
    return {
      followers: socialAnalyticsNumber(data.subreddit?.subscribers),
      following: null,
      posts: null,
      views: null,
      reach: null,
      engagements: socialAnalyticsNumber(data.total_karma),
      status: "partial",
      note: "Reddit profile followers and karma from the official API.",
    };
  }

  return unavailable("Analytics are not available for this platform.");
}

export function socialAnalyticsAvatarUrl(
  snapshotAvatarUrl: string | null | undefined,
  connectionAvatarUrl: string | null | undefined,
) {
  return connectionAvatarUrl || snapshotAvatarUrl || null;
}

export function snapshotRow(row: any, connectionAvatarUrl?: string | null): SocialAnalyticsAccount {
  const refreshing = socialInsightsLeaseIsActive(row);
  const refreshPaused = row.provider === "twitter" && !xAnalyticsReadsEnabled();
  return {
    connectionId: row.connection_id,
    ...(row.period_metrics && { periodMetrics: row.period_metrics }),
    provider: row.provider,
    handle: String(row.provider_handle || "").replace(/^@+/, ""),
    displayName: row.provider_display_name,
    avatarUrl: socialAnalyticsAvatarUrl(row.provider_avatar_url, connectionAvatarUrl),
    followers: socialAnalyticsNumber(row.followers),
    following: socialAnalyticsNumber(row.following),
    posts: socialAnalyticsNumber(row.posts),
    views: socialAnalyticsNumber(row.views),
    reach: socialAnalyticsNumber(row.reach),
    engagements: socialAnalyticsNumber(row.engagements),
    status: row.status,
    note: refreshPaused
      ? "X analytics refresh is paused. Previously imported data is still available."
      : row.note || null,
    fetchedAt: row.fetched_at,
    lastUpdatedAt: row.fetched_at,
    nextRefreshAt: row.next_refresh_at || null,
    ...(row.content_archive_cursor && { archivePending: true }),
    initialImportActive: !refreshPaused && refreshing && !row.history_imported_at,
    refreshPaused,
    refreshing: !refreshPaused && refreshing,
    refreshStartedAt: !refreshPaused && refreshing ? row.refresh_started_at : null,
  };
}

function historyRow(row: any): SocialAnalyticsHistoryPoint {
  return {
    connectionId: row.connection_id,
    followers: socialAnalyticsNumber(row.followers),
    posts: socialAnalyticsNumber(row.posts),
    views: socialAnalyticsNumber(row.views),
    reach: socialAnalyticsNumber(row.reach),
    engagements: socialAnalyticsNumber(row.engagements),
    status: row.status,
    capturedAt: row.captured_at,
    detailMetrics: socialDetailMetrics(row.detail_metrics || {}),
  };
}

function contentRow(row: any): SocialContentInsight {
  return {
    connectionId: row.connection_id,
    provider: row.provider,
    remotePostId: row.remote_post_id,
    remotePostUrl: row.remote_post_url || null,
    contentType: row.content_type,
    caption: row.caption || null,
    thumbnailUrl: row.thumbnail_url || null,
    ...(row.detail_metrics && { detailMetrics: socialDetailMetrics(row.detail_metrics) }),
    publishedAt: row.published_at,
    views: socialAnalyticsNumber(row.views),
    impressions: socialAnalyticsNumber(row.impressions),
    reach: socialAnalyticsNumber(row.reach),
    engagements: socialAnalyticsNumber(row.engagements),
    likes: socialAnalyticsNumber(row.likes),
    comments: socialAnalyticsNumber(row.comments),
    shares: socialAnalyticsNumber(row.shares),
    saves: socialAnalyticsNumber(row.saves),
    fetchedAt: row.fetched_at,
  };
}

export function uniqueStorableSocialContent(content: SocialContentInsight[]) {
  const byPost = new Map<string, SocialContentInsight>();
  for (const item of content) {
    if (item.remotePostId && Number.isFinite(Date.parse(item.publishedAt)))
      byPost.set(item.remotePostId, item);
  }
  return [...byPost.values()];
}

function metaPeriodMetrics(
  payload: any,
  fields: Record<string, SocialDetailMetric>,
): SocialDetailMetrics {
  const values: Partial<Record<SocialDetailMetric, unknown>> = {};
  for (const entry of Array.isArray(payload?.data) ? payload.data : []) {
    const key = fields[entry.name];
    if (key) values[key] = entry.total_value?.value ?? entry.values?.at(-1)?.value;
    if (entry.name !== "follows_and_unfollows") continue;
    for (const breakdown of entry.total_value?.breakdowns || []) {
      if (breakdown.dimension_keys?.[0] !== "follow_type") continue;
      for (const row of breakdown.results || []) {
        const kind = String(row.dimension_values?.[0]).toUpperCase();
        if (["FOLLOWER", "FOLLOW", "FOLLOWS"].includes(kind)) values.follows = row.value;
        if (["NON_FOLLOWER", "NONFOLLOWER", "UNFOLLOW", "UNFOLLOWS"].includes(kind))
          values.unfollows = row.value;
      }
    }
  }
  return socialDetailMetrics(values);
}

async function fetchProviderPeriodMetrics(
  connection: any,
  token: string,
  cachedBreakdowns?: unknown,
): Promise<SocialAccountPeriods> {
  if (connection.provider === "instagram" && hasInstagramInsights(connection.scopes))
    return fetchInstagramProfileMetrics(connection, token, providerJson, cachedBreakdowns);
  if (connection.provider !== "threads" || !connection.scopes?.includes("threads_manage_insights"))
    return {};
  const endpoint = `https://graph.threads.net/v1.0/${encodeURIComponent(connection.provider_user_id)}/threads_insights`;
  const fields = {
    likes: "likes",
    replies: "comments",
    reposts: "reposts",
    quotes: "quotes",
    clicks: "clicks",
  } as const;
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const periods: SocialAccountPeriods = {};
  for (const days of [7, 30, 90, 366] as const) {
    const url = new URL(endpoint);
    url.searchParams.set("metric", Object.keys(fields).join(","));
    url.searchParams.set("since", String(end.getTime() / 1000 - days * 86400));
    url.searchParams.set("until", String(end.getTime() / 1000));
    periods[days] = metaPeriodMetrics(
      await providerJson(url, token).catch(optionalProviderAnalytics),
      fields,
    );
  }
  return periods;
}

async function fetchProviderDailyHistory(
  connection: any,
  token: string,
  currentFollowers: number | null,
): Promise<DailyPerformancePoint[]> {
  const scopes = new Set<string>(connection.scopes || []);
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + 1);
  const start = new Date(end);
  if (connection.provider === "linkedin" && scopes.has("r_member_postAnalytics")) {
    start.setUTCDate(start.getUTCDate() - 366);
    const payloads = await Promise.all(
      LINKEDIN_DAILY_METRICS.map((metric) =>
        providerJson(
          buildLinkedInDailyAnalyticsUrl(metric, start, end),
          token,
          linkedInHeaders(),
        ).catch(optionalProviderAnalytics),
      ),
    );
    return normalizeLinkedInDailyAnalytics(
      payloads.flatMap((payload) => (Array.isArray(payload?.elements) ? payload.elements : [])),
    ).map((point) => ({ ...point, reach: null }));
  }
  if (connection.provider === "facebook" && scopes.has("read_insights")) {
    const points: DailyPerformancePoint[] = [];
    let cursor = end;
    for (let chunk = 0; chunk < 5; chunk += 1) {
      const chunkStart = new Date(cursor);
      chunkStart.setUTCDate(chunkStart.getUTCDate() - (chunk === 4 ? 6 : 90));
      points.push(
        ...normalizeMetaDailyHistory(
          await fetchFacebookPageInsightMetrics(connection.provider_user_id, token, {
            period: "day",
            start: chunkStart,
            end: cursor,
          }),
        ),
      );
      cursor = chunkStart;
    }
    return points.sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
  }
  if (connection.provider === "instagram" && hasInstagramInsights(connection.scopes)) {
    const points: DailyPerformancePoint[] = [];
    let cursor = end;
    for (let chunk = 0; chunk < 3; chunk += 1) {
      const chunkStart = new Date(cursor);
      chunkStart.setUTCDate(chunkStart.getUTCDate() - 30);
      const payloads = await Promise.all(
        INSTAGRAM_DAILY_INSIGHT_METRICS.map(async (metric) => {
          const url = new URL(
            `https://${instagramGraphHost(connection.scopes)}/${process.env.META_GRAPH_API_VERSION?.trim() || "v25.0"}/${encodeURIComponent(connection.provider_user_id)}/insights`,
          );
          url.searchParams.set("metric", metric);
          url.searchParams.set("period", "day");
          url.searchParams.set("metric_type", "time_series");
          url.searchParams.set("since", String(Math.floor(chunkStart.getTime() / 1_000)));
          url.searchParams.set("until", String(Math.floor(cursor.getTime() / 1_000)));
          return providerJson(url, token);
        }),
      );
      points.push(
        ...normalizeMetaDailyHistory({
          data: payloads.flatMap((payload) => (Array.isArray(payload.data) ? payload.data : [])),
        }),
      );
      cursor = chunkStart;
    }
    return points.sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
  }
  if (connection.provider === "threads" && scopes.has("threads_manage_insights")) {
    start.setUTCDate(start.getUTCDate() - 366);
    const url = new URL(
      `https://graph.threads.net/v1.0/${encodeURIComponent(connection.provider_user_id)}/threads_insights`,
    );
    url.searchParams.set("metric", "views");
    url.searchParams.set("since", String(Math.floor(start.getTime() / 1_000)));
    url.searchParams.set("until", String(Math.floor(end.getTime() / 1_000)));
    return normalizeMetaDailyHistory(await providerJson(url, token));
  }
  if (
    connection.provider === "youtube" &&
    scopes.has("https://www.googleapis.com/auth/yt-analytics.readonly")
  ) {
    start.setUTCDate(start.getUTCDate() - 366);
    return normalizeYouTubeAnalyticsHistory(
      await providerJson(buildYouTubeAnalyticsUrl(start, end), token),
      currentFollowers,
    );
  }
  return [];
}

type SocialInsightsQueue = Queue<SocialInsightsBackfillMessage>;

function snapshotSeed(connection: any) {
  return {
    connection_id: connection.id,
    user_id: connection.user_id,
    provider: connection.provider,
    provider_handle: connection.provider_handle,
    provider_display_name: connection.provider_display_name || connection.provider_handle,
    provider_avatar_url: connection.provider_avatar_url || null,
  };
}

async function claimSocialInsightsJobs(
  connections: any[],
  snapshots: SocialInsightsSnapshotLease[],
  now = new Date(),
) {
  const db = supabaseAdmin as any;
  const byConnection = new Map(snapshots.map((snapshot) => [snapshot.connection_id, snapshot]));
  const claimed: NormalizedSocialInsightsBackfillMessage[] = [];
  for (const connection of connections) {
    const existing = byConnection.get(connection.id);
    if (existing?.refresh_job_id) {
      const message = normalizeSocialInsightsBackfillMessage(
        {
          kind: "social_insights_backfill",
          userId: connection.user_id,
          connectionId: connection.id,
          jobId: existing.refresh_job_id,
          stage: existing.refresh_stage === "content" ? "content" : "account",
          cursor: existing.refresh_cursor || null,
          startedAt: now.toISOString(),
        },
        now,
      );
      let recovery = db
        .from("social_analytics_snapshots")
        .update({
          refresh_stage: message.stage,
          refresh_cursor: message.cursor,
          refresh_processing_at: null,
          refresh_started_at: now.toISOString(),
        })
        .eq("connection_id", connection.id)
        .eq("refresh_job_id", message.jobId)
        .or(
          `refresh_started_at.is.null,refresh_started_at.lte.${new Date(
            now.getTime() - SOCIAL_INSIGHTS_LEASE_MS,
          ).toISOString()}`,
        );
      recovery = existing.refresh_stage
        ? recovery.eq("refresh_stage", existing.refresh_stage)
        : recovery.is("refresh_stage", null);
      recovery = existing.refresh_cursor
        ? recovery.eq("refresh_cursor", existing.refresh_cursor)
        : recovery.is("refresh_cursor", null);
      const result = await recovery.select("connection_id").maybeSingle();
      if (result.error) throw new Error("Social analytics recovery could not be prepared.");
      if (result.data) claimed.push(message);
      continue;
    }

    const message = socialInsightsBackfillMessages(connection.user_id, [connection], now)[0];
    const values = {
      ...snapshotSeed(connection),
      refresh_job_id: message.jobId,
      refresh_stage: message.stage,
      refresh_cursor: message.cursor,
      refresh_processing_at: null,
      refresh_started_at: now.toISOString(),
      note: "Bento is importing historical posts and insights. This can take 10–15 minutes.",
    };
    let result: any;
    if (!existing) {
      result = await db
        .from("social_analytics_snapshots")
        .insert(values)
        .select("connection_id")
        .maybeSingle();
      if (result.error?.code === "23505") continue;
    } else {
      let query = db
        .from("social_analytics_snapshots")
        .update(values)
        .eq("connection_id", connection.id);
      query = query.is("refresh_job_id", null);
      if (existing.refresh_started_at) {
        query = query.lte(
          "refresh_started_at",
          new Date(now.getTime() - SOCIAL_INSIGHTS_LEASE_MS).toISOString(),
        );
      }
      result = await query.select("connection_id").maybeSingle();
    }
    if (result.error) throw new Error("Social analytics import could not be prepared.");
    if (result.data) claimed.push(message);
  }
  return claimed;
}

async function releaseUnqueuedSocialInsightsJob(message: NormalizedSocialInsightsBackfillMessage) {
  const staleAt = new Date(Date.now() - SOCIAL_INSIGHTS_LEASE_MS - 1).toISOString();
  let query = (supabaseAdmin as any)
    .from("social_analytics_snapshots")
    .update({
      refresh_processing_at: null,
      refresh_started_at: staleAt,
      note: "Bento is retrying the historical insights import.",
    })
    .eq("connection_id", message.connectionId)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage);
  query = message.cursor
    ? query.eq("refresh_cursor", message.cursor)
    : query.is("refresh_cursor", null);
  const { error } = await query;
  if (error) throw new Error("Social analytics import claim could not be released.");
}

async function dispatchSocialInsightsMessage(
  message: NormalizedSocialInsightsBackfillMessage,
  queue?: SocialInsightsQueue,
  delaySeconds = 0,
) {
  if (queue)
    await queue.send(message, { contentType: "json", ...(delaySeconds ? { delaySeconds } : {}) });
  else await processSocialInsightsBackfillMessage(message);
}

function withSocialInsightsCursor(query: any, cursor: string | null) {
  return cursor ? query.eq("refresh_cursor", cursor) : query.is("refresh_cursor", null);
}

async function claimSocialInsightsCheckpoint(message: NormalizedSocialInsightsBackfillMessage) {
  const db = supabaseAdmin as any;
  const claimedAt = new Date().toISOString();
  const staleAt = new Date(Date.now() - SOCIAL_INSIGHTS_LEASE_MS).toISOString();
  let query = db
    .from("social_analytics_snapshots")
    .update({ refresh_processing_at: claimedAt, refresh_started_at: claimedAt })
    .eq("connection_id", message.connectionId)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage)
    .or(`refresh_processing_at.is.null,refresh_processing_at.lte.${staleAt}`);
  query = withSocialInsightsCursor(query, message.cursor);
  const result = await query.select("connection_id").maybeSingle();
  if (result.error) throw new Error("Social analytics checkpoint could not be claimed.");
  return result.data ? claimedAt : null;
}

async function advanceSocialInsightsCheckpoint(
  message: NormalizedSocialInsightsBackfillMessage,
  processingAt: string,
  next: Pick<NormalizedSocialInsightsBackfillMessage, "stage" | "cursor">,
) {
  const db = supabaseAdmin as any;
  let query = db
    .from("social_analytics_snapshots")
    .update({
      refresh_stage: next.stage,
      refresh_cursor: next.cursor,
      refresh_processing_at: null,
      refresh_started_at: new Date().toISOString(),
    })
    .eq("connection_id", message.connectionId)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage)
    .eq("refresh_processing_at", processingAt);
  query = withSocialInsightsCursor(query, message.cursor);
  const result = await query.select("connection_id").maybeSingle();
  if (result.error) throw new Error("Social analytics checkpoint could not advance.");
  return Boolean(result.data);
}

async function makeSocialInsightsCheckpointStale(message: NormalizedSocialInsightsBackfillMessage) {
  const staleAt = new Date(Date.now() - SOCIAL_INSIGHTS_LEASE_MS - 1).toISOString();
  let query = (supabaseAdmin as any)
    .from("social_analytics_snapshots")
    .update({ refresh_started_at: staleAt, refresh_processing_at: null })
    .eq("connection_id", message.connectionId)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage);
  query = withSocialInsightsCursor(query, message.cursor);
  const result = await query.select("connection_id").maybeSingle();
  if (result.error) throw new Error("Social analytics checkpoint could not be recovered.");
}

async function dispatchSocialInsightsSuccessor(
  message: NormalizedSocialInsightsBackfillMessage,
  queue?: SocialInsightsQueue,
  delaySeconds = 0,
) {
  try {
    await dispatchSocialInsightsMessage(message, queue, delaySeconds);
  } catch (error) {
    await makeSocialInsightsCheckpointStale(message);
    throw error;
  }
}

async function persistSocialInsightsContentPage(connection: any, content: SocialContentInsight[]) {
  const storable = uniqueStorableSocialContent(content);
  if (!storable.length) return;
  const { data: existing, error: existingError } = await (supabaseAdmin as any)
    .from("social_content_insights")
    .select("remote_post_id,thumbnail_url")
    .eq("connection_id", connection.id)
    .in(
      "remote_post_id",
      storable.map((item) => item.remotePostId),
    )
    .limit(storable.length);
  if (existingError) throw new Error("Historical social thumbnails could not be loaded.");
  const storedThumbnails = new Map<string, string>(
    (existing || []).flatMap((row: any) =>
      typeof row.thumbnail_url === "string" && isStoredSocialInsightThumbnailUrl(row.thumbnail_url)
        ? [[row.remote_post_id, row.thumbnail_url] as [string, string]]
        : [],
    ),
  );
  const durable = await Promise.all(
    storable.map(async (item) => ({
      item,
      thumbnailUrl:
        storedThumbnails.get(item.remotePostId) ||
        (["instagram", "facebook", "threads"].includes(connection.provider)
          ? await durableSocialInsightThumbnailUrl({
              userId: connection.user_id,
              connectionId: connection.id,
              provider: connection.provider,
              remotePostId: item.remotePostId,
              url: item.thumbnailUrl,
            })
          : item.thumbnailUrl),
    })),
  );
  const { error } = await (supabaseAdmin as any).from("social_content_insights").upsert(
    durable.map(({ item, thumbnailUrl }) => ({
      connection_id: connection.id,
      user_id: connection.user_id,
      provider: connection.provider,
      remote_post_id: item.remotePostId,
      remote_post_url: item.remotePostUrl,
      content_type: item.contentType,
      caption: item.caption,
      thumbnail_url: thumbnailUrl,
      media_sources: item.mediaSources || [],
      detail_metrics: item.detailMetrics || {},
      published_at: item.publishedAt,
      views: item.views,
      impressions: item.impressions,
      reach: item.reach,
      engagements: item.engagements,
      likes: item.likes,
      comments: item.comments,
      shares: item.shares,
      saves: item.saves,
      fetched_at: item.fetchedAt,
    })),
    { onConflict: "connection_id,remote_post_id" },
  );
  if (error) throw new Error("Historical social content could not be stored.");
}

async function processSocialInsightsAccountStage(
  connection: any,
  message: NormalizedSocialInsightsBackfillMessage,
  processingAt: string,
  queue?: SocialInsightsQueue,
) {
  const db = supabaseAdmin as any;
  const token =
    connection.provider === "twitter" && twitterApiIoEnabled()
      ? ""
      : await accessTokenForConnection(connection);
  const analytics = await fetchProviderAnalytics(connection, token).catch((error) => {
    if (!isSocialInsightsCapabilityError(error)) throw error;
    return unavailable(
      error instanceof Error
        ? error.message
        : "Account analytics are unavailable; importing accessible posts.",
    );
  });
  const warnings: string[] = [];
  let dailyHistory: DailyPerformancePoint[] = [];
  try {
    dailyHistory = await fetchProviderDailyHistory(connection, token, analytics.followers);
  } catch (error) {
    warnings.push(
      error instanceof Error ? error.message : "Historical account analytics could not import.",
    );
  }
  const cached =
    connection.provider === "instagram"
      ? await db
          .from("social_analytics_snapshots")
          .select("period_metrics")
          .eq("connection_id", connection.id)
          .eq("user_id", message.userId)
          .maybeSingle()
      : null;
  const periodMetrics = await fetchProviderPeriodMetrics(
    connection,
    token,
    cached?.data?.period_metrics?.breakdowns,
  ).catch((error) => {
    warnings.push(
      error instanceof Error ? error.message : "Account period totals could not import.",
    );
    return null;
  });
  let snapshotQuery = db
    .from("social_analytics_snapshots")
    .update({
      ...analytics,
      ...(periodMetrics && { period_metrics: periodMetrics }),
      ...(warnings.length
        ? {
            status: analytics.status === "available" ? "partial" : analytics.status,
            note: [analytics.note, ...warnings].filter(Boolean).join(" "),
          }
        : {}),
      fetched_at: new Date().toISOString(),
      refresh_started_at: new Date().toISOString(),
    })
    .eq("connection_id", connection.id)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage)
    .eq("refresh_processing_at", processingAt);
  snapshotQuery = withSocialInsightsCursor(snapshotQuery, message.cursor);
  const snapshot = await snapshotQuery.select("connection_id").maybeSingle();
  if (snapshot.error) throw new Error("Social analytics snapshot could not be stored.");
  if (!snapshot.data) return;
  const currentHistory = await db.from("social_analytics_history").upsert(
    {
      connection_id: connection.id,
      user_id: connection.user_id,
      provider: connection.provider,
      followers: analytics.followers,
      following: analytics.following,
      posts: analytics.posts,
      views: null,
      reach: null,
      engagements: null,
      status: analytics.status,
      captured_at: message.startedAt,
    },
    { onConflict: "connection_id,captured_at" },
  );
  if (currentHistory.error) throw new Error("Social analytics history could not be stored.");
  if (dailyHistory.length) {
    const history = await db.from("social_analytics_history").upsert(
      dailyHistory.map((point) => ({
        connection_id: connection.id,
        user_id: connection.user_id,
        provider: connection.provider,
        followers: point.followers ?? null,
        following: null,
        posts: null,
        views: point.views,
        reach: point.reach,
        engagements: point.engagements,
        detail_metrics: point.detailMetrics || {},
        status: "available",
        captured_at: point.capturedAt,
      })),
      { onConflict: "connection_id,captured_at" },
    );
    if (history.error) throw new Error("Daily social analytics history could not be stored.");
  }
  const successor = { ...message, stage: "content" as const, cursor: null };
  if (!(await advanceSocialInsightsCheckpoint(message, processingAt, successor))) return;
  await dispatchSocialInsightsSuccessor(
    successor,
    queue,
    connection.provider === "twitter" && twitterApiIoEnabled() ? 6 : 0,
  );
}

async function processSocialInsightsContentStage(
  connection: any,
  message: NormalizedSocialInsightsBackfillMessage,
  processingAt: string,
  queue?: SocialInsightsQueue,
) {
  const db = supabaseAdmin as any;
  let resetArchiveCursor = false;
  let latestIndexedPostId: string | null = null;
  if (connection.provider === "twitter" && !message.cursor) {
    const latest = await db
      .from("social_content_insights")
      .select("remote_post_id")
      .eq("connection_id", connection.id)
      .order("published_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest.error) throw new Error("Latest X insight could not be loaded.");
    latestIndexedPostId = latest.data?.remote_post_id || null;
  }
  const archivedAt = Date.parse(connection.contentArchiveCompletedAt || "");
  const trackArchive =
    (connection.provider === "twitter" && twitterApiIoEnabled()) ||
    ["instagram", "facebook", "threads", "tiktok", "youtube"].includes(connection.provider);
  const archiveDue =
    trackArchive &&
    (!Number.isFinite(archivedAt) ||
      Date.now() - archivedAt >= 30 * SOCIAL_INSIGHTS_REFRESH_INTERVAL_MS);
  const page = await fetchSocialContentInsightsPage(
    trackArchive
      ? { ...connection, initialImportComplete: !message.cursor }
      : { ...connection, latestIndexedPostId },
    connection.provider === "twitter" && twitterApiIoEnabled()
      ? ""
      : await accessTokenForConnection(connection),
    message.cursor,
    trackArchive,
  ).catch((error) => {
    if (
      !trackArchive ||
      !message.cursor ||
      !(error instanceof ProviderError) ||
      error.status !== 400 ||
      !/cursor|paging|pagination|page token/i.test(error.message)
    )
      throw error;
    resetArchiveCursor = true;
    return { content: [], nextCursor: null, archiveCursor: null };
  });
  await persistSocialInsightsContentPage(connection, page.content);
  const nextCursor =
    page.nextCursor ||
    (archiveDue && !message.cursor ? connection.contentArchiveCursor || page.archiveCursor : null);
  if (nextCursor && nextCursor !== message.cursor) {
    const successor = { ...message, cursor: nextCursor };
    if (!(await advanceSocialInsightsCheckpoint(message, processingAt, successor))) return;
    await dispatchSocialInsightsSuccessor(
      successor,
      queue,
      connection.provider === "twitter" && twitterApiIoEnabled() ? 6 : 0,
    );
    return;
  }
  const completedAt = new Date();
  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("account_timezone")
    .eq("id", message.userId)
    .maybeSingle();
  if (profileError) throw new Error("Social analytics refresh timezone could not be loaded.");
  let completionQuery = db
    .from("social_analytics_snapshots")
    .update({
      refresh_job_id: null,
      refresh_stage: null,
      refresh_cursor: null,
      refresh_processing_at: null,
      refresh_started_at: null,
      history_imported_at: completedAt.toISOString(),
      ...(archiveDue && {
        content_archive_cursor:
          page.archiveCursor === message.cursor ? null : (page.archiveCursor ?? null),
        content_archive_completed_at:
          resetArchiveCursor || (page.archiveCursor && page.archiveCursor !== message.cursor)
            ? null
            : completedAt.toISOString(),
      }),
      next_refresh_at: nextLocalRefreshAt(profile?.account_timezone || "UTC", completedAt),
    })
    .eq("connection_id", connection.id)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage)
    .eq("refresh_processing_at", processingAt);
  completionQuery = withSocialInsightsCursor(completionQuery, message.cursor);
  const completed = await completionQuery.select("connection_id").maybeSingle();
  if (completed.error) throw new Error("Social analytics completion could not be stored.");
}

async function queueSocialInsightsBackfill(userId: string, force: boolean) {
  const db = supabaseAdmin as any;
  const now = new Date();
  const [{ data: connections, error: connectionError }, { data: snapshots, error: snapshotError }] =
    await Promise.all([
      db
        .from("social_connections")
        .select(SOCIAL_CONNECTION_COLUMNS)
        .eq("user_id", userId)
        .eq("status", "active")
        .order("created_at", { ascending: true })
        .limit(SOCIAL_CONNECTION_LIST_LIMIT),
      db
        .from("social_analytics_snapshots")
        .select(
          "connection_id,fetched_at,refresh_job_id,refresh_stage,refresh_cursor,refresh_processing_at,refresh_started_at,history_imported_at",
        )
        .eq("user_id", userId),
    ]);
  if (connectionError || snapshotError) throw new Error("Social analytics import could not start.");
  if (!connections?.length) return "no_accounts" as const;
  const enabled = connections.filter(
    (connection: any) => connection.provider !== "twitter" || xAnalyticsReadsEnabled(),
  );
  if (!enabled.length) return "paused" as const;
  const active = (snapshots || []).some((snapshot: SocialInsightsSnapshotLease) =>
    socialInsightsLeaseIsActive(snapshot, now),
  );
  const targets = socialInsightsBackfillTargets(enabled, snapshots || [], { force, now });
  if (!targets.length) return active ? ("in_progress" as const) : ("cooldown" as const);
  const messages = await claimSocialInsightsJobs(targets, snapshots || [], now);
  if (!messages.length) return "in_progress" as const;
  const queue = (
    globalThis.__env__ as
      (Env & { SOCIAL_INSIGHTS_QUEUE?: Queue<SocialInsightsBackfillMessage> }) | undefined
  )?.SOCIAL_INSIGHTS_QUEUE;
  const errors: unknown[] = [];
  for (const message of messages) {
    try {
      await dispatchSocialInsightsMessage(message, queue);
    } catch (error) {
      errors.push(error);
      try {
        await releaseUnqueuedSocialInsightsJob(message);
      } catch (releaseError) {
        errors.push(releaseError);
      }
    }
  }
  if (errors.length) throw errors[0];
  return "started" as const;
}

type InitialSocialInsightsDependencies = {
  load: () => Promise<{ connection: any | null; snapshot: SocialInsightsSnapshotLease | null }>;
  claim: (
    connection: any,
    snapshot: SocialInsightsSnapshotLease | null,
  ) => Promise<NormalizedSocialInsightsBackfillMessage[]>;
  dispatch: (message: NormalizedSocialInsightsBackfillMessage) => Promise<unknown>;
  release: (message: NormalizedSocialInsightsBackfillMessage) => Promise<unknown>;
  markDue: () => Promise<unknown>;
};

export async function queueInitialSocialInsightsImport(
  userId: string,
  connectionId: string,
  dependencies?: InitialSocialInsightsDependencies,
) {
  const db = supabaseAdmin as any;
  const defaults: InitialSocialInsightsDependencies = {
    load: async () => {
      const [{ data: connection, error }, { data: snapshot, error: snapshotError }] =
        await Promise.all([
          db
            .from("social_connections")
            .select(SOCIAL_CONNECTION_COLUMNS)
            .eq("id", connectionId)
            .eq("user_id", userId)
            .eq("status", "active")
            .maybeSingle(),
          db
            .from("social_analytics_snapshots")
            .select(
              "connection_id,fetched_at,refresh_job_id,refresh_stage,refresh_cursor,refresh_processing_at,refresh_started_at,history_imported_at",
            )
            .eq("connection_id", connectionId)
            .eq("user_id", userId)
            .maybeSingle(),
        ]);
      if (error || snapshotError)
        throw new Error("Initial social analytics import could not load.");
      return { connection, snapshot };
    },
    claim: (connection, snapshot) =>
      claimSocialInsightsJobs([connection], snapshot ? [snapshot] : [], new Date()),
    dispatch: async (message) => {
      const queue = (
        globalThis.__env__ as
          (Env & { SOCIAL_INSIGHTS_QUEUE?: Queue<SocialInsightsBackfillMessage> }) | undefined
      )?.SOCIAL_INSIGHTS_QUEUE;
      await dispatchSocialInsightsMessage(message, queue);
    },
    release: releaseUnqueuedSocialInsightsJob,
    markDue: async () => {
      const { error } = await db
        .from("social_analytics_snapshots")
        .update({
          refresh_job_id: null,
          refresh_stage: null,
          refresh_cursor: null,
          refresh_processing_at: null,
          refresh_started_at: null,
          next_refresh_at: new Date().toISOString(),
        })
        .eq("connection_id", connectionId)
        .eq("user_id", userId);
      if (error) throw new Error("Initial social analytics retry could not be scheduled.");
    },
  };
  const deps = dependencies || defaults;
  const { connection, snapshot } = await deps.load();
  if (
    !connection ||
    snapshot?.history_imported_at ||
    snapshot?.refresh_job_id ||
    socialInsightsLeaseIsActive(snapshot)
  ) {
    return false;
  }
  const messages = await deps.claim(connection, snapshot);
  if (!messages.length) return false;
  for (const message of messages) {
    try {
      await deps.dispatch(message);
    } catch (error) {
      await deps.release(message);
      await deps.markDue();
      throw error;
    }
  }
  return true;
}

export async function processSocialInsightsBackfillMessage(
  input: SocialInsightsBackfillMessage,
  queue?: SocialInsightsQueue,
) {
  const message = normalizeSocialInsightsBackfillMessage(input);
  const db = supabaseAdmin as any;
  if (!planHasEntitlement(await getPlan(message.userId), "socialAnalytics")) {
    // An acknowledged job must not retain its lease forever. Otherwise expired
    // trials repeatedly occupy the stale-recovery batch and starve paying users.
    let deferred = db
      .from("social_analytics_snapshots")
      .update({
        refresh_job_id: null,
        refresh_stage: null,
        refresh_cursor: null,
        refresh_processing_at: null,
        refresh_started_at: null,
        next_refresh_at: new Date(Date.now() + SOCIAL_INSIGHTS_REFRESH_INTERVAL_MS).toISOString(),
      })
      .eq("connection_id", message.connectionId)
      .eq("user_id", message.userId)
      .eq("refresh_job_id", message.jobId)
      .eq("refresh_stage", message.stage);
    deferred = withSocialInsightsCursor(deferred, message.cursor);
    const result = await deferred;
    if (result.error) throw new Error("Social analytics refresh could not be deferred.");
    return;
  }
  const [{ data: connection, error }, { data: initialSnapshot, error: snapshotError }] =
    await Promise.all([
      db
        .from("social_connections")
        .select(SOCIAL_CONNECTION_COLUMNS)
        .eq("id", message.connectionId)
        .eq("user_id", message.userId)
        .eq("status", "active")
        .maybeSingle(),
      db
        .from("social_analytics_snapshots")
        .select(
          "refresh_job_id,refresh_stage,refresh_cursor,refresh_processing_at,history_imported_at,content_archive_cursor,content_archive_completed_at",
        )
        .eq("connection_id", message.connectionId)
        .eq("user_id", message.userId)
        .maybeSingle(),
    ]);
  if (error || !connection)
    throw new ProviderError(
      "This social connection is no longer available.",
      "connection_unavailable",
      false,
      404,
    );
  if (snapshotError || !initialSnapshot)
    throw new Error("Social analytics import state could not be loaded.");
  let checkpoint: SocialInsightsCheckpoint = initialSnapshot;
  if (!checkpoint.refresh_job_id) {
    const claimed = await db
      .from("social_analytics_snapshots")
      .update({
        refresh_job_id: message.jobId,
        refresh_stage: message.stage,
        refresh_cursor: message.cursor,
        refresh_processing_at: null,
        refresh_started_at: message.startedAt,
      })
      .eq("connection_id", message.connectionId)
      .eq("user_id", message.userId)
      .is("refresh_job_id", null)
      .select("refresh_job_id,refresh_stage,refresh_cursor")
      .maybeSingle();
    if (claimed.error) throw new Error("Legacy social analytics import could not be claimed.");
    if (!claimed.data) return;
    checkpoint = claimed.data;
  } else if (checkpoint.refresh_job_id === message.jobId && !checkpoint.refresh_stage) {
    const upgraded = await db
      .from("social_analytics_snapshots")
      .update({
        refresh_stage: message.stage,
        refresh_cursor: message.cursor,
        refresh_processing_at: null,
      })
      .eq("connection_id", message.connectionId)
      .eq("user_id", message.userId)
      .eq("refresh_job_id", message.jobId)
      .is("refresh_stage", null)
      .select("refresh_job_id,refresh_stage,refresh_cursor")
      .maybeSingle();
    if (upgraded.error)
      throw new Error("Legacy social analytics checkpoint could not be upgraded.");
    if (!upgraded.data) return;
    checkpoint = upgraded.data;
  }
  if (!socialInsightsCheckpointMatches(checkpoint, message)) return;
  const processingAt = await claimSocialInsightsCheckpoint(message);
  if (!processingAt) return;
  if (connection.provider === "twitter" && !xAnalyticsReadsEnabled()) {
    const paused = await db
      .from("social_analytics_snapshots")
      .update({
        note: "Paid X reads are paused by the cost policy. Showing previously imported data.",
        refresh_job_id: null,
        refresh_stage: null,
        refresh_cursor: null,
        refresh_processing_at: null,
        refresh_started_at: null,
        next_refresh_at: new Date(Date.now() + 86400000).toISOString(),
      })
      .eq("connection_id", connection.id)
      .eq("user_id", message.userId)
      .eq("refresh_job_id", message.jobId)
      .eq("refresh_processing_at", processingAt);
    if (paused.error) throw new Error("X insights pause could not be saved.");
    return;
  }
  await withProviderBudgetWorkspace(message.userId, async () => {
    if (message.stage === "account")
      await processSocialInsightsAccountStage(connection, message, processingAt, queue);
    else
      await processSocialInsightsContentStage(
        {
          ...connection,
          initialImportComplete: Boolean(initialSnapshot.history_imported_at),
          contentArchiveCursor: initialSnapshot.content_archive_cursor,
          contentArchiveCompletedAt: initialSnapshot.content_archive_completed_at,
        },
        message,
        processingAt,
        queue,
      );
  });
}

export async function failSocialInsightsBackfillMessage(
  input: SocialInsightsBackfillMessage,
  error: unknown,
) {
  const message = normalizeSocialInsightsBackfillMessage(input);
  const capabilityLimited = message.stage === "content" && isSocialInsightsCapabilityError(error);
  const terminalProviderError =
    error instanceof ProviderBudgetError || (error instanceof ProviderError && !error.retryable);
  // An insights endpoint can reject a scope or request while publishing still works.
  // Only a connection health check or a publishing failure may expire the connection.
  let query = (supabaseAdmin as any)
    .from("social_analytics_snapshots")
    .update({
      status: capabilityLimited ? "partial" : "error",
      note: capabilityLimited
        ? "Account insights are ready. This platform did not provide access to older post insights."
        : error instanceof ProviderBudgetError
          ? "Analytics refresh reached its usage limit or its budget is unavailable. Previously imported data is still available."
          : error instanceof ProviderError && error.status === 401
            ? "Social insights could not authenticate with this provider. Publishing access may still work."
            : "Historical insights could not import. Reconnect the account or try refreshing again.",
      refresh_job_id: null,
      refresh_stage: null,
      refresh_cursor: null,
      refresh_processing_at: null,
      refresh_started_at: null,
      next_refresh_at: new Date(Date.now() + SOCIAL_INSIGHTS_REFRESH_INTERVAL_MS).toISOString(),
      ...(capabilityLimited || terminalProviderError
        ? { history_imported_at: new Date().toISOString() }
        : {}),
      fetched_at: new Date().toISOString(),
    })
    .eq("connection_id", message.connectionId)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage);
  query = withSocialInsightsCursor(query, message.cursor);
  const result = await query;
  if (result.error) throw new Error("Social analytics failure state could not be stored.");
}

export async function releaseSocialInsightsBackfillMessage(input: SocialInsightsBackfillMessage) {
  const message = normalizeSocialInsightsBackfillMessage(input);
  let query = (supabaseAdmin as any)
    .from("social_analytics_snapshots")
    .update({ refresh_processing_at: null })
    .eq("connection_id", message.connectionId)
    .eq("user_id", message.userId)
    .eq("refresh_job_id", message.jobId)
    .eq("refresh_stage", message.stage);
  query = withSocialInsightsCursor(query, message.cursor);
  const result = await query;
  if (result.error) throw new Error("Social analytics delivery lease could not be released.");
}

export async function requeueStaleSocialInsightsBackfills(queue?: SocialInsightsQueue) {
  if (!queue) return { queued: 0 };
  const db = supabaseAdmin as any;
  const now = new Date();
  const { data: snapshots, error } = await db
    .from("social_analytics_snapshots")
    .select(
      "connection_id,refresh_job_id,refresh_stage,refresh_cursor,refresh_processing_at,refresh_started_at,history_imported_at",
    )
    .not("refresh_started_at", "is", null)
    .lte("refresh_started_at", new Date(now.getTime() - SOCIAL_INSIGHTS_LEASE_MS).toISOString())
    .order("refresh_started_at", { ascending: true })
    .limit(25);
  if (error) throw new Error("Stale social analytics imports could not be loaded.");
  if (!snapshots?.length) return { queued: 0 };
  const { data: connections, error: connectionError } = await db
    .from("social_connections")
    .select(SOCIAL_CONNECTION_COLUMNS)
    .in(
      "id",
      snapshots.map((snapshot: SocialInsightsSnapshotLease) => snapshot.connection_id),
    )
    .eq("status", "active")
    .limit(snapshots.length);
  if (connectionError) throw new Error("Stale social analytics connections could not be loaded.");
  const messages = await claimSocialInsightsJobs(connections || [], snapshots, now);
  for (const message of messages) {
    try {
      await dispatchSocialInsightsMessage(message, queue);
    } catch (sendError) {
      const staleAt = new Date(now.getTime() - SOCIAL_INSIGHTS_LEASE_MS - 1).toISOString();
      const { error: heartbeatError } = await db
        .from("social_analytics_snapshots")
        .update({ refresh_started_at: staleAt })
        .eq("connection_id", message.connectionId)
        .eq("refresh_job_id", message.jobId);
      if (heartbeatError) throw new Error("Stale social analytics import could not be released.");
      throw sendError;
    }
  }
  return { queued: messages.length };
}

type DueSocialInsightsRefresh = {
  connection_id: string;
  user_id: string;
  job_id: string;
  stage: "account";
  cursor: null;
  started_at: string;
};

type DueSocialInsightsDependencies = {
  claim: () => Promise<DueSocialInsightsRefresh[]>;
  release: (claim: DueSocialInsightsRefresh) => Promise<unknown>;
};

const dueSocialInsightsDependencies: DueSocialInsightsDependencies = {
  claim: async () => {
    const { data, error } = await (supabaseAdmin as any).rpc(
      "claim_due_social_insights_refreshes",
      { p_limit: 25 },
    );
    if (error) throw new Error("Due social analytics refreshes could not be claimed.");
    return (data || []) as DueSocialInsightsRefresh[];
  },
  release: async (claim) => {
    const { error } = await (supabaseAdmin as any)
      .from("social_analytics_snapshots")
      .update({
        refresh_job_id: null,
        refresh_stage: null,
        refresh_cursor: null,
        refresh_processing_at: null,
        refresh_started_at: null,
        next_refresh_at: new Date().toISOString(),
      })
      .eq("connection_id", claim.connection_id)
      .eq("user_id", claim.user_id)
      .eq("refresh_job_id", claim.job_id);
    if (error) throw new Error("Due social analytics refresh could not be released.");
  },
};

export async function enqueueDueSocialInsightsRefreshes(
  queue:
    | {
        send: (
          message: SocialInsightsBackfillMessage,
          options?: { contentType: "json" },
        ) => Promise<unknown>;
      }
    | undefined,
  _now = new Date(),
  dependencies: DueSocialInsightsDependencies = dueSocialInsightsDependencies,
) {
  if (!queue) return { queued: 0 };
  const claims = await dependencies.claim();
  let queued = 0;
  const errors: unknown[] = [];
  for (const claim of claims) {
    const message: NormalizedSocialInsightsBackfillMessage = {
      kind: "social_insights_backfill",
      userId: claim.user_id,
      connectionId: claim.connection_id,
      jobId: claim.job_id,
      stage: claim.stage,
      cursor: claim.cursor,
      startedAt: claim.started_at,
    };
    try {
      await queue.send(message, { contentType: "json" });
      queued += 1;
    } catch (error) {
      errors.push(error);
      try {
        await dependencies.release(claim);
      } catch (releaseError) {
        errors.push(releaseError);
      }
    }
  }
  if (errors.length) throw errors[0];
  return { queued };
}

export async function loadSocialAnalyticsPages(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: unknown }>,
) {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await fetchPage(from, from + 999);
    if (page.error) throw new Error("Historical social analytics could not be loaded.");
    rows.push(...(page.data || []));
    if (!page.data || page.data.length < 1000) return rows;
  }
}

async function loadSocialAnalytics(userId: string, allContent = false) {
  const db = supabaseAdmin as any;
  let profileResult = await db
    .from("profiles")
    .select("username,social_insights_enabled,social_insights_period_days")
    .eq("id", userId)
    .maybeSingle();
  if (profileResult.error?.code === "42703") {
    profileResult = await db
      .from("profiles")
      .select("username,social_insights_enabled")
      .eq("id", userId)
      .maybeSingle();
  }
  const { data: profile, error: profileError } = profileResult;
  if (profileError) throw new Error("Social analytics could not be loaded.");

  const { data: rows, error } = await db
    .from("social_analytics_snapshots")
    .select("*")
    .eq("user_id", userId)
    .order("provider", { ascending: true });
  if (error) throw new Error("Social analytics could not be loaded.");
  const connectionResult = await db
    .from("social_connections")
    .select("id,provider_avatar_url")
    .eq("user_id", userId)
    .eq("status", "active")
    .limit(SOCIAL_CONNECTION_LIST_LIMIT);
  if (connectionResult.error) throw new Error("Social analytics could not be loaded.");
  const connectionAvatars = new Map<string, string | null>(
    (connectionResult.data || []).map(
      (connection: any) =>
        [connection.id, connection.provider_avatar_url] as [string, string | null],
    ),
  );
  const accounts = (rows || []).map((row: any) =>
    snapshotRow(row, connectionAvatars.get(row.connection_id)),
  );
  const cutoff = new Date(Date.now() - 366 * 24 * 60 * 60_000).toISOString();
  const [historyRows, contentRows] = await Promise.all([
    loadSocialAnalyticsPages((from, to) =>
      db
        .from("social_analytics_history")
        .select(
          "connection_id,followers,posts,views,reach,engagements,status,captured_at,detail_metrics",
        )
        .eq("user_id", userId)
        .gte("captured_at", cutoff)
        .order("captured_at", { ascending: true })
        .order("connection_id", { ascending: true })
        .range(from, to),
    ),
    loadSocialAnalyticsPages((from, to) => {
      let query = db
        .from("social_content_insights")
        .select(`${SOCIAL_INSIGHT_COLUMNS},detail_metrics`)
        .eq("user_id", userId);
      if (!allContent) query = query.gte("published_at", cutoff);
      return query
        .order("published_at", { ascending: false })
        .order("connection_id", { ascending: true })
        .order("remote_post_id", { ascending: true })
        .range(from, to);
    }),
  ]);
  const activeIds = new Set(
    accounts.map((account: SocialAnalyticsAccount) => account.connectionId),
  );
  const content = contentRows
    .map(contentRow)
    .filter((item: SocialContentInsight) => activeIds.has(item.connectionId));
  return {
    accounts,
    history: historyRows
      .map(historyRow)
      .filter((point: SocialAnalyticsHistoryPoint) => activeIds.has(point.connectionId)),
    content,
    summary: summarizeSocialAnalytics(accounts),
    shareEnabled: Boolean(profile?.social_insights_enabled),
    displayPeriodDays: normalizeSocialInsightsDisplayPeriod(profile?.social_insights_period_days),
    username: profile?.username || null,
    publicUrl: profile?.username ? publicProfileUrl(profile.username, "insights") : null,
    generatedAt: new Date().toISOString(),
  };
}

const PUBLIC_CONTENT_COLUMNS =
  "connection_id, provider, remote_post_id, remote_post_url, content_type, caption, thumbnail_url, published_at, views, impressions, reach, engagements, likes, comments, shares, saves, fetched_at";

export async function loadPublicSocialAnalytics(userId: string) {
  const db = supabaseAdmin as any;
  let profileResult = await db
    .from("profiles")
    .select("username,social_insights_enabled,social_insights_period_days")
    .eq("id", userId)
    .maybeSingle();
  if (profileResult.error?.code === "42703") {
    profileResult = await db
      .from("profiles")
      .select("username,social_insights_enabled")
      .eq("id", userId)
      .maybeSingle();
  }
  const { data: profile, error: profileError } = profileResult;
  if (profileError) throw new Error("Social analytics could not be loaded.");
  const displayPeriodDays = normalizeSocialInsightsDisplayPeriod(
    profile?.social_insights_period_days,
  );
  const cutoff = new Date(Date.now() - displayPeriodDays * 24 * 60 * 60_000).toISOString();
  const [snapshotResult, connectionResult, contentResult] = await Promise.all([
    db
      .from("social_analytics_snapshots")
      .select(
        "connection_id,provider,provider_handle,provider_display_name,provider_avatar_url,followers,following,posts,views,reach,engagements,status,note,fetched_at,refresh_started_at,history_imported_at,next_refresh_at",
      )
      .eq("user_id", userId)
      .order("provider", { ascending: true }),
    db
      .from("social_connections")
      .select("id,provider_avatar_url")
      .eq("user_id", userId)
      .eq("status", "active")
      .limit(SOCIAL_CONNECTION_LIST_LIMIT),
    db
      .from("social_content_insights")
      .select(PUBLIC_CONTENT_COLUMNS)
      .eq("user_id", userId)
      .gte("published_at", cutoff)
      .order("published_at", { ascending: false })
      .limit(1000),
  ]);
  if (snapshotResult.error || connectionResult.error || contentResult.error) {
    throw new Error("Social analytics could not be loaded.");
  }
  const connectionAvatars = new Map<string, string | null>(
    (connectionResult.data || []).map(
      (connection: any) =>
        [connection.id, connection.provider_avatar_url] as [string, string | null],
    ),
  );
  const accounts = (snapshotResult.data || []).map((row: any) =>
    snapshotRow(row, connectionAvatars.get(row.connection_id)),
  );
  const activeIds = new Set(
    accounts.map((account: SocialAnalyticsAccount) => account.connectionId),
  );
  // ponytail: 1000 newest posts in the display window. Upgrade path is the dashboard pager.
  const content = (contentResult.data || [])
    .map(contentRow)
    .filter((item: SocialContentInsight) => activeIds.has(item.connectionId));
  const periodAccounts = socialAnalyticsAccountsForPeriod(accounts, content, displayPeriodDays);
  return {
    accounts: periodAccounts,
    history: [] as ReturnType<typeof historyRow>[],
    content,
    summary: summarizeSocialAnalytics(periodAccounts),
    shareEnabled: Boolean(profile?.social_insights_enabled),
    displayPeriodDays,
    username: profile?.username || null,
    publicUrl: profile?.username ? publicProfileUrl(profile.username, "insights") : null,
    generatedAt: new Date().toISOString(),
  };
}

export const getSocialAnalytics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const plan = await getPlan(context.userId);
    if (!planHasEntitlement(plan, "socialAnalytics")) {
      return { locked: true as const, ...(await loadSocialAnalytics(context.userId)) };
    }
    await enforceRequestRateLimit("EXPENSIVE_API_RATE_LIMITER", "social-analytics", context.userId);
    return { locked: false as const, ...(await loadSocialAnalytics(context.userId, true)) };
  });

export const refreshSocialAnalytics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const plan = await getPlan(context.userId);
    if (!planHasEntitlement(plan, "socialAnalytics"))
      throw new Error("Upgrade for social analytics.");
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "social-analytics-refresh",
      context.userId,
    );
    const refreshOutcome = await queueSocialInsightsBackfill(context.userId, true);
    return { ...(await loadSocialAnalytics(context.userId, true)), refreshOutcome };
  });

export const getSocialInsightMedia = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({
        connectionId: z.string().uuid(),
        postId: z.string().min(1).max(512),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    if (!planHasEntitlement(await getPlan(context.userId), "socialAnalytics")) return [];
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "social-insight-media",
      context.userId,
    );
    const { data: post, error } = await (supabaseAdmin as any)
      .from("social_content_insights")
      .select("media_sources")
      .eq("connection_id", data.connectionId)
      .eq("remote_post_id", data.postId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("This post’s media could not load.");
    return contentMediaSources(post?.media_sources);
  });

export const getTikTokInsightCovers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({
        connectionId: z.string().uuid(),
        postIds: z
          .array(z.string().regex(/^\d{1,30}$/))
          .min(1)
          .max(20),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    if (!planHasEntitlement(await getPlan(context.userId), "socialAnalytics")) return {};
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "tiktok-insight-covers",
      context.userId,
    );
    const db = supabaseAdmin as any;
    const [connection, posts] = await Promise.all([
      db
        .from("social_connections")
        .select(SOCIAL_CONNECTION_COLUMNS)
        .eq("id", data.connectionId)
        .eq("user_id", context.userId)
        .eq("provider", "tiktok")
        .eq("status", "active")
        .maybeSingle(),
      db
        .from("social_content_insights")
        .select("remote_post_id")
        .eq("connection_id", data.connectionId)
        .eq("user_id", context.userId)
        .in("remote_post_id", data.postIds)
        .limit(data.postIds.length),
    ]);
    if (connection.error || posts.error) throw new Error("TikTok previews could not load.");
    const ids = (posts.data || []).map((post: any) => String(post.remote_post_id));
    if (!connection.data || !ids.length) return {};
    return fetchTikTokInsightCovers(await accessTokenForConnection(connection.data), ids);
  });

export const setPublicSocialInsights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => z.object({ enabled: z.boolean() }).parse(input))
  .handler(async ({ context, data }) => {
    const plan = await getPlan(context.userId);
    if (!planHasEntitlement(plan, "socialAnalytics"))
      throw new Error("Upgrade to share social insights.");
    if (data.enabled) {
      const { data: conflict } = await supabaseAdmin
        .from("pages")
        .select("id")
        .eq("user_id", context.userId)
        .eq("slug", "insights")
        .maybeSingle();
      if (conflict)
        throw new Error('Rename your existing "insights" page before enabling live stats.');
    }
    const { data: profile, error } = await (supabaseAdmin as any)
      .from("profiles")
      .update({ social_insights_enabled: data.enabled })
      .eq("id", context.userId)
      .select("username,social_insights_enabled")
      .single();
    if (error) throw new Error("The public Insights page could not be updated.");
    await setSystemPageVisibility(
      context.supabase,
      context.userId,
      "insights",
      data.enabled,
      undefined,
      "manual",
    );
    return {
      enabled: Boolean(profile.social_insights_enabled),
      publicUrl: profile.username ? publicProfileUrl(profile.username, "insights") : null,
    };
  });

export const setPublicSocialInsightsPeriod = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z.object({ days: z.union([z.literal(30), z.literal(90), z.literal(365)]) }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const plan = await getPlan(context.userId);
    if (!planHasEntitlement(plan, "socialAnalytics"))
      throw new Error("Upgrade to customize public social insights.");
    const { error } = await (supabaseAdmin as any)
      .from("profiles")
      .update({ social_insights_period_days: data.days })
      .eq("id", context.userId);
    if (error) throw new Error("The public Insights period could not be updated.");
    return { displayPeriodDays: data.days };
  });

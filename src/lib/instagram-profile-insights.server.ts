/* eslint-disable @typescript-eslint/no-explicit-any -- Meta responses are normalized before caching. */
import { ProviderError } from "./social-publisher.server";
import {
  socialDetailMetrics,
  socialMetricValue,
  type SocialAccountPeriods,
  type SocialDetailMetric,
  type SocialDetailMetrics,
} from "./social-insights-metrics";
import {
  instagramGraphHost,
  instagramProfileInsights,
  type InstagramProfileInsights,
  type InstagramInsightBreakdown,
} from "./instagram-profile-insights";

type Read = (url: URL, token: string) => Promise<any>;
const FIELDS = {
  views: "views",
  reach: "reach",
  accounts_engaged: "engagedAccounts",
  total_interactions: "engagements",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  saves: "saves",
  replies: "storyReplies",
  profile_links_taps: "profileLinkTaps",
  reposts: "reposts",
} as const;

function optional(error: unknown) {
  if (error instanceof ProviderError) {
    // Graph also reports OAuth and throttling failures as HTTP 400.
    // These must never fan out into individual metric probes.
    if (["102", "190"].includes(error.code)) throw error;
    if (["1", "2", "4", "17", "32", "613", "80000", "80001", "80002", "80004"].includes(error.code))
      throw new ProviderError(
        error.message,
        error.code,
        true,
        error.status,
        error.retryAfterSeconds,
      );
  }
  if (
    !(error instanceof ProviderError) ||
    error.retryable ||
    ![400, 403, 404].includes(error.status || 0)
  )
    throw error;
  return { data: [] };
}

async function batch<T, R>(items: readonly T[], map: (value: T) => Promise<R>) {
  const result: R[] = [];
  for (let index = 0; index < items.length; index += 3)
    result.push(...(await Promise.all(items.slice(index, index + 3).map(map))));
  return result;
}

export function instagramInsightBreakdowns(payload: any): InstagramInsightBreakdown[] {
  const result: InstagramInsightBreakdown[] = [];
  for (const metric of Array.isArray(payload?.data) ? payload.data : []) {
    if (typeof metric.name !== "string") continue;
    for (const breakdown of Array.isArray(metric.total_value?.breakdowns)
      ? metric.total_value.breakdowns
      : []) {
      const dimensions = breakdown.dimension_keys;
      if (
        !Array.isArray(dimensions) ||
        !dimensions.length ||
        dimensions.length > 4 ||
        !dimensions.every((key) => typeof key === "string")
      )
        continue;
      const values = (Array.isArray(breakdown.results) ? breakdown.results : [])
        .flatMap((row: any) => {
          const value = socialMetricValue(row.value);
          if (
            value === undefined ||
            !Array.isArray(row.dimension_values) ||
            row.dimension_values.length !== dimensions.length
          )
            return [];
          return [
            { labels: row.dimension_values.map((v: unknown) => String(v).slice(0, 200)), value },
          ];
        })
        .slice(0, 45);
      if (values.length) result.push({ metric: metric.name, dimensions, values });
    }
  }
  return result;
}

export async function fetchInstagramProfileMetrics(
  connection: { provider_user_id: string; scopes?: string[] },
  token: string,
  read: Read,
  cached?: unknown,
  now = new Date(),
): Promise<SocialAccountPeriods> {
  const endpoint = `https://${instagramGraphHost(connection.scopes)}/${process.env.META_GRAPH_API_VERSION?.trim() || "v25.0"}/${encodeURIComponent(connection.provider_user_id)}/insights`;
  const end = new Date(now);
  end.setUTCHours(0, 0, 0, 0);
  const range = (days: number, offset = 0) => ({
    since: new Date(end.getTime() - (days + offset) * 86400000).toISOString(),
    until: new Date(end.getTime() - offset * 86400000).toISOString(),
  });
  const request = async (names: string[], params: Record<string, string>): Promise<any> => {
    const url = new URL(endpoint);
    url.searchParams.set("metric", names.join(","));
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return read(url, token).catch(optional);
  };
  const group = async (names: string[], params: Record<string, string>) => {
    const payload = await request(names, params);
    const data: any[] = Array.isArray(payload?.data) ? [...payload.data] : [];
    // A missing or unsupported optional field must not erase supported results.
    const missing = names.filter((name) => !data.some((metric) => metric.name === name));
    if (names.length > 1 && missing.length) {
      for (const payload of await batch(missing, (name) => request([name], params)))
        data.push(...(Array.isArray(payload?.data) ? payload.data : []));
    }
    return { data };
  };
  const periodParams = (days: number, offset = 0): Record<string, string> => {
    const { since, until } = range(days, offset);
    return {
      period: "day",
      metric_type: "total_value",
      since: String(Date.parse(since) / 1000),
      until: String(Date.parse(until) / 1000),
    };
  };
  const totals: SocialDetailMetrics[] = [];
  for (const [days, offset] of [
    [7, 0],
    [30, 0],
    [30, 30],
    [30, 60],
  ]) {
    const params = periodParams(days, offset);
    const activity = await group(Object.keys(FIELDS), params);
    const follows = await request(["follows_and_unfollows"], {
      ...params,
      breakdown: "follow_type",
    });
    const values: Partial<Record<SocialDetailMetric, unknown>> = {};
    for (const metric of activity.data) {
      const field = FIELDS[metric.name as keyof typeof FIELDS];
      if (field) values[field] = metric.total_value?.value;
    }
    for (const breakdown of instagramInsightBreakdowns(follows)) {
      for (const row of breakdown.values) {
        const kind = row.labels[0].toUpperCase();
        if (["FOLLOWER", "FOLLOW", "FOLLOWS"].includes(kind)) values.follows = row.value;
        if (["NON_FOLLOWER", "NONFOLLOWER", "UNFOLLOW", "UNFOLLOWS"].includes(kind))
          values.unfollows = row.value;
      }
    }
    totals.push(socialDetailMetrics(values));
  }
  const quarter: SocialDetailMetrics = {};
  for (const key of Object.keys(totals[1]) as SocialDetailMetric[]) {
    if (key === "reach" || key === "engagedAccounts") continue;
    const values = totals.slice(1).map((metrics) => metrics[key]);
    if (values.every((v): v is number => v !== undefined))
      quarter[key] = values.reduce((a, b) => a + b, 0);
  }
  const periods: SocialAccountPeriods = { 7: totals[0], 30: totals[1], 90: quarter };
  const previous = instagramProfileInsights(cached);
  const age = previous ? now.getTime() - Date.parse(previous.fetchedAt) : Infinity;
  if (previous && age >= 0 && age < 23 * 3600000) return { ...periods, breakdowns: previous };

  const details: InstagramProfileInsights = {
    fetchedAt: now.toISOString(),
    periods: { 7: { ...range(7), breakdowns: [] }, 30: { ...range(30), breakdowns: [] } },
    onlineFollowers: [],
    onlineFollowersDate: null,
  };
  for (const days of [7, 30] as const) {
    const params = periodParams(days);
    const queries: { names: string[]; params: Record<string, string> }[] = [
      {
        names: ["views", "reach", "likes", "comments", "saves", "shares", "total_interactions"],
        params: { ...params, breakdown: "media_product_type" },
      },
      { names: ["views"], params: { ...params, breakdown: "follower_type" } },
      { names: ["reach"], params: { ...params, breakdown: "follow_type" } },
      { names: ["profile_links_taps"], params: { ...params, breakdown: "contact_button_type" } },
    ];
    // Demographics use timeframe, never since/until. Old timeframes are deprecated.
    for (const metric of [
      "follower_demographics",
      "engaged_audience_demographics",
      "reached_audience_demographics",
    ]) {
      for (const dimension of ["age", "gender", "country", "city"]) {
        queries.push({
          names: [metric],
          params: {
            period: "lifetime",
            metric_type: "total_value",
            timeframe: days === 7 ? "this_week" : "this_month",
            breakdown: dimension,
          },
        });
      }
    }
    // Group fallback has concurrency three; process groups sequentially.
    for (const query of queries)
      details.periods[days].breakdowns.push(
        ...instagramInsightBreakdowns(await group(query.names, query.params)),
      );
  }
  const online = await request(["online_followers"], {
    period: "lifetime",
    since: String(Math.floor(now.getTime() / 1000) - 30 * 86400),
    until: String(Math.floor(now.getTime() / 1000)),
  });
  const latest = online.data
    ?.find((metric: any) => metric.name === "online_followers")
    ?.values?.at(-1);
  if (latest?.value && typeof latest.value === "object") {
    details.onlineFollowers = Object.entries(latest.value)
      .flatMap(([hour, count]) => {
        const value = socialMetricValue(count);
        return /^\d{1,2}$/.test(hour) && Number(hour) < 24 && value !== undefined
          ? [{ hour: Number(hour), value }]
          : [];
      })
      .sort((a, b) => a.hour - b.hour);
    details.onlineFollowersDate = typeof latest.end_time === "string" ? latest.end_time : null;
  }
  return { ...periods, breakdowns: details };
}

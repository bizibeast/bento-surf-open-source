import { fetchTwitterApiIoTimeline, twitterApiIoEnabled } from "./twitterapi-io.server";
import { reserveXAnalyticsRead, xAnalyticsReadsEnabled } from "./provider-budget.server";
/* eslint-disable @typescript-eslint/no-explicit-any -- Provider payloads are normalized here. */
import { readResponseText } from "./request-security.server";
import { socialApiErrorMessage, socialApiPayloadHasError } from "./social-provider-response";
import { ProviderError } from "./social-publisher.server";
import { contentMediaSources, type ContentMediaSource } from "./content-media";
import {
  socialDetailMetrics,
  socialMetricValue,
  type SocialDetailMetrics,
} from "./social-insights-metrics";
import type { SocialProvider } from "./social-scheduler";

export type SocialContentInsight = {
  connectionId: string;
  provider: SocialProvider;
  remotePostId: string;
  remotePostUrl: string | null;
  contentType: "text" | "image" | "video" | "carousel" | "link" | "other";
  caption: string | null;
  thumbnailUrl: string | null;
  publishedAt: string;
  views: number | null;
  impressions: number | null;
  reach: number | null;
  engagements: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  fetchedAt: string;
  mediaSources?: ContentMediaSource[];
  detailMetrics?: SocialDetailMetrics;
};

function graphPostMedia(item: any): ContentMediaSource[] {
  const entries =
    Array.isArray(item.children?.data) && item.children.data.length ? item.children.data : [item];
  return contentMediaSources(
    entries
      .map((asset: any, index: number) => ({
        id: String(asset.id || `${item.id}:${index}`),
        type: String(asset.media_type).toUpperCase() === "VIDEO" ? "video" : "image",
        url: asset.media_url || null,
      }))
      .filter((asset: ContentMediaSource) => asset.url),
  );
}

function facebookPostMedia(item: any): ContentMediaSource[] {
  const attachments = Array.isArray(item.attachments?.data) ? item.attachments.data : [];
  const entries = attachments.flatMap(
    (attachment: any) => attachment.subattachments?.data || [attachment],
  );
  const media = entries
    .map((asset: any, index: number) => ({
      id: String(asset.target?.id || `${item.id}:${index}`),
      type: String(asset.media_type || asset.type)
        .toLowerCase()
        .includes("video")
        ? "video"
        : "image",
      url: asset.media?.source || asset.media?.image?.src || null,
    }))
    .filter((asset: any) => asset.url);
  if (!media.length && item.full_picture)
    media.push({
      id: `${item.id}:preview`,
      type: entries.some((asset: any) => String(asset.media_type).includes("video"))
        ? "thumbnail"
        : "image",
      url: item.full_picture,
    });
  return contentMediaSources(media);
}

type ProviderContentInsight = Omit<SocialContentInsight, "connectionId" | "provider" | "fetchedAt">;

export type LinkedInPostMetric =
  "IMPRESSION" | "MEMBERS_REACHED" | "REACTION" | "COMMENT" | "RESHARE" | "POST_SAVE";

export type SocialContentInsightsPage = {
  content: SocialContentInsight[];
  nextCursor: string | null;
  archiveCursor?: string | null;
};

type CursorState = Record<string, string | number | boolean>;
type ProviderPage = { items: ProviderContentInsight[]; nextState: CursorState | null };

const LINKEDIN_POST_METRICS: readonly LinkedInPostMetric[] = [
  "IMPRESSION",
  "MEMBERS_REACHED",
  "REACTION",
  "COMMENT",
  "RESHARE",
  "POST_SAVE",
];

function linkedInHeaders() {
  return {
    "LinkedIn-Version": process.env.LINKEDIN_API_VERSION?.trim() || "202606",
    "X-Restli-Protocol-Version": "2.0.0",
    "X-RestLi-Method": "FINDER",
  };
}

export function buildLinkedInPostsUrl(author: string, start = 0) {
  const url = new URL("https://api.linkedin.com/rest/posts");
  url.searchParams.set("author", author);
  url.searchParams.set("q", "author");
  url.searchParams.set("count", "6");
  url.searchParams.set("sortBy", "LAST_MODIFIED");
  if (start) url.searchParams.set("start", String(start));
  return url;
}

export function buildLinkedInMemberPostAnalyticsUrl(entity: string, metric: LinkedInPostMetric) {
  const url = new URL("https://api.linkedin.com/rest/memberCreatorPostAnalytics");
  const entityType = entity.includes(":ugcPost:") ? "ugc" : "share";
  url.searchParams.set("q", "entity");
  url.searchParams.set("entity", `(${entityType}:${entity})`);
  url.searchParams.set("queryType", metric);
  url.searchParams.set("aggregation", "TOTAL");
  return url;
}

export function buildYouTubeChannelUrl(channelId: string, part: string) {
  const url = new URL("https://www.googleapis.com/youtube/v3/channels");
  url.searchParams.set("part", part);
  url.searchParams.set("id", channelId);
  return url;
}

function linkedInMetricType(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return String(Object.values(value)[0] || "");
  return "";
}

export function normalizeLinkedInPostAnalytics(rows: any[]) {
  const metrics = new Map(
    rows.map((row) => [linkedInMetricType(row?.metricType), count(row?.count)]),
  );
  const likes = metrics.get("REACTION") ?? null;
  const comments = metrics.get("COMMENT") ?? null;
  const shares = metrics.get("RESHARE") ?? null;
  const saves = metrics.get("POST_SAVE") ?? null;
  return {
    impressions: metrics.get("IMPRESSION") ?? null,
    reach: metrics.get("MEMBERS_REACHED") ?? null,
    likes,
    comments,
    shares,
    saves,
    engagements: sum(likes, comments, shares, saves),
  };
}

function count(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.trunc(value);
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.trunc(parsed);
  }
  return null;
}

function sum(...values: Array<number | null>) {
  const available = values.filter((value): value is number => value !== null);
  return available.length ? available.reduce((total, value) => total + value, 0) : null;
}

function safeCursorState(provider: SocialProvider, state: CursorState) {
  for (const value of Object.values(state)) {
    if (typeof value === "string") {
      if (value.length > 2_048 || /:\/\/|access_token|bearer\s/i.test(value))
        throw new Error(`Unsafe ${provider} pagination cursor.`);
    } else if (
      (typeof value === "number" && (!Number.isFinite(value) || value < 0)) ||
      (typeof value !== "number" && typeof value !== "boolean")
    ) {
      throw new Error(`Invalid ${provider} pagination cursor.`);
    }
  }
  return state;
}

function encodeCursor(provider: SocialProvider, state: CursorState | null) {
  if (!state) return null;
  return btoa(JSON.stringify({ v: 1, p: provider, s: safeCursorState(provider, state) }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function decodeCursor(provider: SocialProvider, cursor?: string | null): CursorState {
  if (!cursor) return {};
  try {
    const normalized = cursor.replaceAll("-", "+").replaceAll("_", "/");
    const payload = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    if (payload?.v !== 1 || payload?.p !== provider || !payload?.s || Array.isArray(payload.s))
      throw new Error("provider mismatch");
    return safeCursorState(provider, payload.s);
  } catch {
    throw new Error("Invalid social content pagination cursor.");
  }
}

async function providerJson(
  url: string | URL,
  token: string,
  options: { method?: "GET" | "POST"; body?: unknown; headers?: Record<string, string> } = {},
) {
  await reserveXAnalyticsRead(url);
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "bento.surf-social-content-insights",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await readResponseText(response, 2 * 1024 * 1024);
  const payload = text ? JSON.parse(text) : {};
  if (!response.ok || socialApiPayloadHasError(payload)) {
    throw new ProviderError(
      socialApiErrorMessage(payload, "Historical social content is temporarily unavailable."),
      String(response.status),
      response.status === 429 || response.status >= 500,
      response.status,
    );
  }
  return payload;
}

function graphAfter(payload: any) {
  if (typeof payload?.paging?.cursors?.after === "string") return payload.paging.cursors.after;
  if (typeof payload?.paging?.next !== "string") return null;
  try {
    return new URL(payload.paging.next).searchParams.get("after");
  } catch {
    return null;
  }
}

async function graphPage(url: URL, token: string, after?: string) {
  if (after) url.searchParams.set("after", after);
  const payload = await providerJson(url, token);
  return {
    items: Array.isArray(payload.data) ? payload.data : [],
    after: graphAfter(payload),
  };
}

async function mapInBatches<T, R>(items: T[], size: number, mapper: (item: T) => Promise<R>) {
  const mapped: R[] = [];
  for (let index = 0; index < items.length; index += size) {
    mapped.push(...(await Promise.all(items.slice(index, index + size).map(mapper))));
  }
  return mapped;
}

function unavailableItemInsights(error: unknown) {
  if (
    !(error instanceof ProviderError) ||
    error.retryable ||
    error.status === 401 ||
    (error.status !== 400 && error.status !== 403 && error.status !== 404)
  )
    throw error;
  return { data: [] };
}

function graphThumbnail(item: any, kind: string): string | null {
  const child = item.children?.data?.[0];
  if (kind === "VIDEO") return item.thumbnail_url || null;
  return (
    item.thumbnail_url ||
    item.media_url ||
    child?.thumbnail_url ||
    (String(child?.media_type).toUpperCase() === "IMAGE" ? child.media_url : null)
  );
}

function metricMap(payload: any) {
  return new Map<string, number | null>(
    (Array.isArray(payload?.data) ? payload.data : []).map((metric: any) => [
      metric.name,
      socialMetricValue(metric.total_value?.value ?? metric.values?.at(-1)?.value) ?? null,
    ]),
  );
}

const INSTAGRAM_PAGE_SIZE = 6;
const INSTAGRAM_POST_METRICS = [
  "views",
  "reach",
  "total_interactions",
  "saved",
  "shares",
  "likes",
  "comments",
];
const INSTAGRAM_REEL_METRICS = [
  "reels_skip_rate",
  "ig_reels_avg_watch_time",
  "ig_reels_video_view_total_time",
];

async function graphPostMetrics(
  endpoint: string,
  token: string,
  required: string[],
  optional: string[],
) {
  const read = (metrics: string[]) =>
    providerJson(`${endpoint}?metric=${metrics.join(",")}`, token);
  const readGroup = async (names: string[]) => {
    if (!names.length) return new Map<string, number | null>();
    const metrics = metricMap(await read(names).catch(unavailableItemInsights));
    // An unsupported optional metric must not discard supported watch metrics.
    // Only retry names omitted by the group, once each; auth/rate errors propagate.
    const missing = names.filter((name) => !metrics.has(name));
    if (names.length > 1 && missing.length) {
      const individual = await Promise.all(
        missing.map((name) => read([name]).catch(unavailableItemInsights).then(metricMap)),
      );
      for (const entry of individual) for (const [key, value] of entry) metrics.set(key, value);
    }
    return metrics;
  };
  const [base, extra] = await Promise.all([readGroup(required), readGroup(optional)]);
  return new Map([...base, ...extra]);
}

function seconds(milliseconds: number | null | undefined) {
  return milliseconds == null ? undefined : milliseconds / 1000;
}

async function fetchInstagram(
  connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v25.0";
  const owner = state.source === "me";
  const facebookLogin = connection.scopes?.includes("instagram_manage_insights") === true;
  const graphHost = facebookLogin ? "graph.facebook.com" : "graph.instagram.com";
  const url = new URL(
    owner
      ? `https://${graphHost}/${version}/me/media`
      : `https://${graphHost}/${version}/${encodeURIComponent(connection.provider_user_id)}/media`,
  );
  url.searchParams.set(
    "fields",
    "id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp,like_count,comments_count,children{id,media_type,media_url,thumbnail_url}",
  );
  url.searchParams.set("limit", String(INSTAGRAM_PAGE_SIZE));
  let page = await graphPage(url, token, typeof state.after === "string" ? state.after : undefined);
  let source = owner ? "me" : "account";
  if (!page.items.length && !state.after && !owner) {
    const fallbackUrl = new URL(`https://${graphHost}/${version}/me/media`);
    fallbackUrl.search = url.search;
    page = await graphPage(fallbackUrl, token);
    source = "me";
  }
  const media = page.items.slice(0, INSTAGRAM_PAGE_SIZE);
  const items = await mapInBatches(media, 6, async (item: any): Promise<ProviderContentInsight> => {
    const reel = String(item.media_product_type).toUpperCase() === "REELS";
    const endpoint = `https://${graphHost}/${version}/${encodeURIComponent(item.id)}/insights`;
    const [nativeMetrics, crosspostMetrics] = await Promise.all([
      graphPostMetrics(
        endpoint,
        token,
        INSTAGRAM_POST_METRICS,
        reel ? INSTAGRAM_REEL_METRICS : ["follows", "profile_visits", "profile_activity"],
      ),
      // Crossposting is optional. Keep its unsupported-metric responses separate
      // from native watch time so ordinary Reels need fewer fallback requests.
      graphPostMetrics(
        endpoint,
        token,
        [],
        [
          "facebook_views",
          ...(reel ? ["crossposted_views"] : []),
          ...(facebookLogin ? ["total_views", "total_likes", "total_comments"] : []),
        ],
      ),
    ]);
    const metrics = new Map([...nativeMetrics, ...crosspostMetrics]);
    // Reposts were introduced independently of the legacy media metrics.
    const reposts = metricMap(
      await providerJson(
        `https://${graphHost}/${version}/${encodeURIComponent(item.id)}/insights?metric=reposts`,
        token,
      ).catch(unavailableItemInsights),
    ).get("reposts");
    const likes = metrics.get("likes") ?? count(item.like_count) ?? null;
    const comments = metrics.get("comments") ?? count(item.comments_count) ?? null;
    const shares = metrics.get("shares") ?? null;
    const saves = metrics.get("saved") ?? null;
    const kind = String(item.media_type || "").toUpperCase();
    return {
      remotePostId: String(item.id),
      remotePostUrl: item.permalink || null,
      contentType:
        kind === "VIDEO"
          ? "video"
          : kind === "CAROUSEL_ALBUM"
            ? "carousel"
            : kind === "IMAGE"
              ? "image"
              : "other",
      caption: item.caption || null,
      thumbnailUrl: graphThumbnail(item, kind),
      mediaSources: graphPostMedia(item),
      publishedAt: item.timestamp,
      views: metrics.get("views") ?? null,
      impressions: null,
      reach: metrics.get("reach") ?? null,
      engagements: metrics.get("total_interactions") ?? sum(likes, comments, shares, saves),
      likes,
      comments,
      shares,
      saves,
      detailMetrics: socialDetailMetrics({
        reposts,
        follows: metrics.get("follows"),
        profileVisits: metrics.get("profile_visits"),
        profileActivity: metrics.get("profile_activity"),
        facebookViews: metrics.get("facebook_views"),
        crosspostedViews: metrics.get("crossposted_views"),
        totalViews: metrics.get("total_views"),
        totalLikes: metrics.get("total_likes"),
        totalComments: metrics.get("total_comments"),
        skipRate: metrics.get("reels_skip_rate"),
        averageWatchSeconds: seconds(metrics.get("ig_reels_avg_watch_time")),
        watchSeconds: seconds(metrics.get("ig_reels_video_view_total_time")),
      }),
    };
  });
  return {
    items,
    nextState: page.after ? { after: page.after, source } : null,
  };
}

async function fetchFacebook(
  connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v25.0";
  const url = new URL(
    `https://graph.facebook.com/${version}/${encodeURIComponent(connection.provider_user_id)}/posts`,
  );
  url.searchParams.set("limit", "25");
  const scopes = new Set<string>(connection.scopes || []);
  url.searchParams.set(
    "fields",
    [
      "id,message,created_time,permalink_url,full_picture,attachments{media_type,type,target,media,subattachments{media_type,type,target,media}},shares,comments.limit(0).summary(true),reactions.limit(0).summary(true)",
      scopes.has("read_insights")
        ? "insights.metric(post_media_view,post_total_media_view_unique)"
        : null,
    ]
      .filter(Boolean)
      .join(","),
  );
  let page;
  try {
    page = await graphPage(url, token, typeof state.after === "string" ? state.after : undefined);
  } catch (error) {
    // A Page can expose posts without supporting the optional insights expansion.
    unavailableItemInsights(error);
    if (!scopes.has("read_insights")) throw error;
    url.searchParams.set(
      "fields",
      url.searchParams.get("fields")!.replace(/,insights\.metric\([^)]*\)/, ""),
    );
    page = await graphPage(url, token, typeof state.after === "string" ? state.after : undefined);
  }
  const items = await mapInBatches(
    page.items.slice(0, 25),
    5,
    async (item: any): Promise<ProviderContentInsight> => {
      const metrics = metricMap(item.insights);
      const likes = count(item.reactions?.summary?.total_count);
      const comments = count(item.comments?.summary?.total_count);
      const shares = count(item.shares?.count);
      const attachment = item.attachments?.data?.[0];
      const mediaType = String(attachment?.media_type || attachment?.type || "").toLowerCase();
      const isVideo = /video|reel/.test(mediaType);
      const videoId = attachment?.target?.id;
      const reel = mediaType.includes("reel") || /\/reels?\//.test(item.permalink_url || "");
      const videoMetrics =
        isVideo && videoId && scopes.has("read_insights")
          ? metricMap(
              await providerJson(
                `https://graph.facebook.com/${version}/${encodeURIComponent(videoId)}/video_insights?metric=${
                  reel
                    ? "post_video_avg_time_watched,post_video_view_time,blue_reels_play_count"
                    : "total_video_avg_time_watched,total_video_view_total_time,total_video_30s_views"
                }`,
                token,
              ).catch(unavailableItemInsights),
            )
          : new Map<string, number | null>();
      return {
        remotePostId: String(item.id),
        remotePostUrl: item.permalink_url || null,
        contentType: isVideo
          ? "video"
          : item.full_picture
            ? "image"
            : item.message
              ? "text"
              : "other",
        caption: item.message || null,
        thumbnailUrl:
          item.full_picture ||
          attachment?.media?.image?.src ||
          attachment?.subattachments?.data?.[0]?.media?.image?.src ||
          null,
        mediaSources: facebookPostMedia(item),
        publishedAt: item.created_time,
        views: metrics.get("post_media_view") ?? videoMetrics.get("blue_reels_play_count") ?? null,
        impressions: null,
        reach: metrics.get("post_total_media_view_unique") ?? null,
        engagements: sum(likes, comments, shares),
        likes,
        comments,
        shares,
        saves: null,
        detailMetrics: socialDetailMetrics({
          averageWatchSeconds: seconds(
            videoMetrics.get("post_video_avg_time_watched") ??
              videoMetrics.get("total_video_avg_time_watched"),
          ),
          watchSeconds: seconds(
            videoMetrics.get("post_video_view_time") ??
              videoMetrics.get("total_video_view_total_time"),
          ),
          qualifiedViews: videoMetrics.get("total_video_30s_views"),
        }),
      };
    },
  );
  return { items, nextState: page.after ? { after: page.after } : null };
}

async function fetchThreads(
  connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  const owner = state.source === "me";
  const url = new URL(
    owner
      ? "https://graph.threads.net/v1.0/me/threads"
      : `https://graph.threads.net/v1.0/${encodeURIComponent(connection.provider_user_id)}/threads`,
  );
  url.searchParams.set(
    "fields",
    "id,media_type,text,timestamp,permalink,thumbnail_url,media_url,children{id,media_type,media_url,thumbnail_url}",
  );
  url.searchParams.set("limit", "6");
  let page = await graphPage(url, token, typeof state.after === "string" ? state.after : undefined);
  let source = owner ? "me" : "account";
  if (!page.items.length && !state.after && !owner) {
    const fallbackUrl = new URL("https://graph.threads.net/v1.0/me/threads");
    fallbackUrl.search = url.search;
    page = await graphPage(fallbackUrl, token);
    source = "me";
  }
  const items = await mapInBatches(
    page.items.slice(0, 6),
    6,
    async (item: any): Promise<ProviderContentInsight> => {
      const metrics = await graphPostMetrics(
        `https://graph.threads.net/v1.0/${encodeURIComponent(item.id)}/insights`,
        token,
        ["views", "likes", "replies", "reposts", "quotes"],
        ["follows", "profile_visits"],
      );
      const likes = metrics.get("likes") ?? null;
      const comments = metrics.get("replies") ?? null;
      const reposts = metrics.get("reposts") ?? null;
      const quotes = metrics.get("quotes") ?? null;
      const kind = String(item.media_type || "").toUpperCase();
      return {
        remotePostId: String(item.id),
        remotePostUrl: item.permalink || null,
        contentType:
          kind === "VIDEO"
            ? "video"
            : kind === "IMAGE"
              ? "image"
              : ["CAROUSEL_ALBUM", "CAROUSEL"].includes(kind)
                ? "carousel"
                : "text",
        caption: item.text || null,
        thumbnailUrl: graphThumbnail(item, kind),
        mediaSources: graphPostMedia(item),
        publishedAt: item.timestamp,
        views: metrics.get("views") ?? null,
        impressions: null,
        reach: null,
        engagements: sum(likes, comments, reposts, quotes),
        likes,
        comments,
        shares: sum(reposts, quotes),
        detailMetrics: socialDetailMetrics({
          reposts,
          quotes,
          follows: metrics.get("follows"),
          profileVisits: metrics.get("profile_visits"),
        }),
        saves: null,
      };
    },
  );
  return { items, nextState: page.after ? { after: page.after, source } : null };
}

async function fetchTikTok(
  _connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  const cursor = typeof state.cursor === "number" ? state.cursor : undefined;
  const payload = await providerJson(
    "https://open.tiktokapis.com/v2/video/list/?fields=id,create_time,cover_image_url,share_url,video_description,title,duration,like_count,comment_count,share_count,view_count",
    token,
    { method: "POST", body: { max_count: 20, ...(cursor !== undefined ? { cursor } : {}) } },
  );
  const source = Array.isArray(payload.data?.videos) ? payload.data.videos.slice(0, 20) : [];
  const items = source.flatMap((item: any): ProviderContentInsight[] => {
    const publishedAt = new Date(Number(item.create_time) * 1_000);
    if (!item.id || !Number.isFinite(publishedAt.getTime())) return [];
    const likes = count(item.like_count);
    const comments = count(item.comment_count);
    const shares = count(item.share_count);
    return [
      {
        remotePostId: String(item.id),
        remotePostUrl: item.share_url || null,
        contentType: "video",
        caption: item.video_description || item.title || null,
        thumbnailUrl: item.cover_image_url || null,
        mediaSources: contentMediaSources(
          item.cover_image_url
            ? [{ id: `${item.id}:cover`, type: "thumbnail", url: item.cover_image_url }]
            : [],
        ),
        publishedAt: publishedAt.toISOString(),
        views: count(item.view_count),
        impressions: null,
        reach: null,
        engagements: sum(likes, comments, shares),
        likes,
        comments,
        shares,
        saves: null,
        detailMetrics: socialDetailMetrics({ durationSeconds: item.duration }),
      },
    ];
  });
  const next = count(payload.data?.cursor);
  return {
    items,
    nextState: payload.data?.has_more && next !== null ? { cursor: next } : null,
  };
}

export async function fetchTikTokInsightCovers(token: string, ids: string[]) {
  const payload = await providerJson(
    "https://open.tiktokapis.com/v2/video/query/?fields=id,cover_image_url",
    token,
    { method: "POST", body: { filters: { video_ids: ids } } },
  );
  const covers: Record<string, string> = {};
  for (const video of Array.isArray(payload.data?.videos) ? payload.data.videos : []) {
    if (ids.includes(video.id) && typeof video.cover_image_url === "string")
      covers[video.id] = video.cover_image_url;
  }
  return covers;
}

async function fetchTwitter(
  connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  if (!xAnalyticsReadsEnabled()) return { items: [], nextState: null };
  // Refresh metrics on the most recent page, even when no new post was published.
  // Using since_id on daily refreshes left likes/views on existing posts frozen.
  // Initial imports retain their baseline and the four-page archive bound.
  const sinceId = connection.initialImportComplete
    ? ""
    : typeof state.sinceId === "string"
      ? state.sinceId
      : typeof connection.latestIndexedPostId === "string"
        ? connection.latestIndexedPostId
        : "";
  const pageNumber = typeof state.pageNumber === "number" ? state.pageNumber : 0;
  const url = new URL(
    `https://api.x.com/2/users/${encodeURIComponent(connection.provider_user_id)}/tweets`,
  );
  url.searchParams.set("max_results", connection.initialImportComplete ? "10" : "25");
  url.searchParams.set("exclude", "retweets,replies");
  url.searchParams.set("tweet.fields", "created_at,public_metrics,attachments");
  url.searchParams.set("expansions", "attachments.media_keys");
  url.searchParams.set(
    "media.fields",
    "media_key,type,url,preview_image_url,variants,public_metrics,duration_ms",
  );
  if (/^\d{1,30}$/.test(sinceId)) url.searchParams.set("since_id", sinceId);
  if (typeof state.paginationToken === "string")
    url.searchParams.set("pagination_token", state.paginationToken);
  const payload = twitterApiIoEnabled()
    ? await fetchTwitterApiIoTimeline(
        connection.provider_user_id,
        typeof state.ioCursor === "string" ? state.ioCursor : undefined,
      )
    : await providerJson(url, token);
  const source = Array.isArray(payload.data) ? payload.data.slice(0, 25) : [];
  const media = new Map<string, any>(
    (Array.isArray(payload.includes?.media) ? payload.includes.media : []).map((item: any) => [
      item.media_key,
      item,
    ]),
  );
  const items = source.flatMap((item: any): ProviderContentInsight[] => {
    if (!item.id || !Number.isFinite(Date.parse(item.created_at || ""))) return [];
    const metrics = item.public_metrics || {};
    const likes = count(metrics.like_count);
    const comments = count(metrics.reply_count);
    const reposts = count(metrics.retweet_count);
    const quotes = count(metrics.quote_count);
    const attachments = (item.attachments?.media_keys || [])
      .map((key: string) => media.get(key))
      .filter(Boolean);
    const attachment = attachments[0];
    const mediaSources = contentMediaSources(
      attachments.map((asset: any) => {
        const video = (asset.variants || [])
          .filter((variant: any) => variant.content_type === "video/mp4")
          .sort(
            (a: any, b: any) =>
              Number(b.bit_rate || b.bitrate || 0) - Number(a.bit_rate || a.bitrate || 0),
          )[0];
        return {
          id: asset.media_key,
          type: asset.type === "photo" ? "image" : video ? "video" : "thumbnail",
          url: asset.type === "photo" ? asset.url : video?.url || asset.preview_image_url,
        };
      }),
    );
    return [
      {
        remotePostId: String(item.id),
        remotePostUrl: `https://x.com/${encodeURIComponent(connection.provider_handle)}/status/${encodeURIComponent(item.id)}`,
        contentType:
          attachment?.type === "video" || attachment?.type === "animated_gif"
            ? "video"
            : attachment
              ? "image"
              : "text",
        caption: item.text || null,
        thumbnailUrl: attachment?.preview_image_url || attachment?.url || null,
        mediaSources,
        publishedAt: item.created_at,
        views: count(attachment?.public_metrics?.view_count),
        impressions: count(metrics.impression_count),
        reach: null,
        engagements: sum(likes, comments, reposts, quotes, count(metrics.bookmark_count)),
        likes,
        comments,
        shares: sum(reposts, quotes),
        detailMetrics: socialDetailMetrics({
          reposts,
          quotes,
          durationSeconds: seconds(attachment?.duration_ms),
        }),
        saves: count(metrics.bookmark_count),
      },
    ];
  });
  const next = typeof payload.meta?.next_token === "string" ? payload.meta.next_token : null;
  // A bounded first import protects a new workspace with a very large archive.
  // Subsequent refreshes are limited to one page by fetchSocialContentInsightsPage.
  return {
    items,
    nextState: twitterApiIoEnabled()
      ? next
        ? { ioCursor: next }
        : null
      : next && pageNumber < 3
        ? { paginationToken: next, sinceId, pageNumber: pageNumber + 1 }
        : null,
  };
}

async function fetchLinkedIn(
  connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  const scopes = new Set<string>(connection.scopes || []);
  if (!scopes.has("r_member_social") || !scopes.has("r_member_postAnalytics")) {
    return { items: [], nextState: null };
  }
  const start = typeof state.start === "number" && state.start >= 0 ? state.start : 0;
  const payload = await providerJson(
    buildLinkedInPostsUrl(connection.provider_user_id, start),
    token,
    {
      headers: linkedInHeaders(),
    },
  );
  const pagePosts = Array.isArray(payload.elements) ? payload.elements.slice(0, 6) : [];
  const posts = pagePosts.filter((post: any) => {
    const publishedAt = Number(post.publishedAt ?? post.createdAt);
    return post.id && Number.isFinite(publishedAt) && publishedAt > 0;
  });
  const insights: ProviderContentInsight[] = [];

  // Six posts × six metrics plus the finder request stays below the 50-subrequest ceiling.
  for (let index = 0; index < posts.length; index += 3) {
    const batch = posts.slice(index, index + 3);
    insights.push(
      ...(await Promise.all(
        batch.map(async (post: any): Promise<ProviderContentInsight> => {
          const metricRows = (
            await Promise.all(
              LINKEDIN_POST_METRICS.map(async (metric) => {
                try {
                  const analytics = await providerJson(
                    buildLinkedInMemberPostAnalyticsUrl(String(post.id), metric),
                    token,
                    { headers: linkedInHeaders() },
                  );
                  return Array.isArray(analytics.elements) ? analytics.elements : [];
                } catch (error) {
                  if (metric === "IMPRESSION") throw error;
                  return [];
                }
              }),
            )
          ).flat();
          const metrics = normalizeLinkedInPostAnalytics(metricRows);
          const content = post.content || {};
          const mediaId = String(content.media?.id || "");
          const publishedAt = Number(post.publishedAt || post.createdAt);
          const assets = content.multiImage?.images || (mediaId ? [{ id: mediaId }] : []);
          const mediaSources = contentMediaSources(
            assets.map((asset: any) => ({
              id: String(asset.id || ""),
              type: String(asset.id).includes(":video:") ? "video" : "image",
              url: null,
            })),
          );
          return {
            remotePostId: String(post.id),
            remotePostUrl: post.id ? `https://www.linkedin.com/feed/update/${post.id}/` : null,
            contentType: content.multiImage
              ? "carousel"
              : mediaId
                ? mediaId.includes(":video:")
                  ? "video"
                  : "image"
                : content.article
                  ? "link"
                  : post.commentary
                    ? "text"
                    : "other",
            caption: post.commentary || content.article?.title || null,
            mediaSources,
            thumbnailUrl:
              typeof content.article?.thumbnail === "string" ? content.article.thumbnail : null,
            publishedAt: new Date(publishedAt).toISOString(),
            views: null,
            ...metrics,
          };
        }),
      )),
    );
  }
  return {
    items: insights,
    nextState: pagePosts.length === 6 ? { start: start + pagePosts.length } : null,
  };
}

async function fetchYouTube(
  connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  const channel = await providerJson(
    buildYouTubeChannelUrl(connection.provider_user_id, "contentDetails"),
    token,
  );
  const uploads = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) return { items: [], nextState: null };
  const playlistUrl = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
  playlistUrl.searchParams.set("part", "contentDetails");
  playlistUrl.searchParams.set("playlistId", uploads);
  playlistUrl.searchParams.set("maxResults", "50");
  if (typeof state.pageToken === "string")
    playlistUrl.searchParams.set("pageToken", state.pageToken);
  const playlist = await providerJson(playlistUrl, token);
  const playlistItems = Array.isArray(playlist.items) ? playlist.items.slice(0, 50) : [];
  const ids = playlistItems.flatMap((item: any) =>
    item.contentDetails?.videoId ? [String(item.contentDetails.videoId)] : [],
  );
  let videos: any[] = [];
  if (ids.length) {
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "snippet,statistics");
    url.searchParams.set("id", ids.join(","));
    url.searchParams.set("maxResults", "50");
    const payload = await providerJson(url, token);
    videos = Array.isArray(payload.items) ? payload.items : [];
  }
  const analytics = new Map<string, Record<string, number | null>>();
  if (
    ids.length &&
    (connection.scopes || []).includes("https://www.googleapis.com/auth/yt-analytics.readonly")
  ) {
    const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
    url.searchParams.set("ids", "channel==MINE");
    url.searchParams.set("startDate", "2005-04-23");
    url.searchParams.set("endDate", new Date().toISOString().slice(0, 10));
    url.searchParams.set("dimensions", "video");
    url.searchParams.set(
      "metrics",
      "views,likes,comments,shares,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,videosAddedToPlaylists",
    );
    url.searchParams.set("filters", `video==${ids.join(",")}`);
    url.searchParams.set("maxResults", "50");
    const payload = await providerJson(url, token).catch(() => null);
    const headers = (payload?.columnHeaders || []).map((header: any) => header.name);
    for (const row of Array.isArray(payload?.rows) ? payload.rows : []) {
      const values = Object.fromEntries(
        headers.map((header: string, index: number) => [
          header,
          socialMetricValue(row[index]) ?? null,
        ]),
      );
      if (typeof row[headers.indexOf("video")] === "string")
        analytics.set(row[headers.indexOf("video")], values);
    }
  }
  const items = videos.flatMap((item): ProviderContentInsight[] => {
    if (!item.id || !Number.isFinite(Date.parse(item.snippet?.publishedAt || ""))) return [];
    const report = analytics.get(String(item.id));
    const likes = report?.likes ?? count(item.statistics?.likeCount);
    const comments = report?.comments ?? count(item.statistics?.commentCount);
    const shares = report?.shares ?? null;
    return [
      {
        remotePostId: String(item.id),
        remotePostUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(item.id)}`,
        contentType: "video",
        caption: item.snippet?.title || item.snippet?.description || null,
        thumbnailUrl:
          item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          item.snippet?.thumbnails?.default?.url ||
          null,
        mediaSources: contentMediaSources(
          item.snippet?.thumbnails?.high?.url
            ? [{ id: `${item.id}:cover`, type: "thumbnail", url: item.snippet.thumbnails.high.url }]
            : [],
        ),
        publishedAt: item.snippet?.publishedAt,
        views: report?.views ?? count(item.statistics?.viewCount),
        impressions: null,
        reach: null,
        engagements: sum(likes, comments, shares),
        likes,
        comments,
        shares,
        saves: null,
        detailMetrics: socialDetailMetrics({
          follows: report?.subscribersGained,
          unfollows: report?.subscribersLost,
          watchSeconds:
            report?.estimatedMinutesWatched == null
              ? undefined
              : report.estimatedMinutesWatched * 60,
          averageWatchSeconds: report?.averageViewDuration,
          averageViewedPercent: report?.averageViewPercentage,
          playlistAdds: report?.videosAddedToPlaylists,
        }),
      },
    ];
  });
  const next = typeof playlist.nextPageToken === "string" ? playlist.nextPageToken : null;
  return { items, nextState: next ? { pageToken: next } : null };
}

async function fetchReddit(
  connection: any,
  token: string,
  state: CursorState,
): Promise<ProviderPage> {
  const url = new URL(
    `https://oauth.reddit.com/user/${encodeURIComponent(connection.provider_handle)}/submitted`,
  );
  url.searchParams.set("limit", "25");
  url.searchParams.set("raw_json", "1");
  if (typeof state.after === "string") url.searchParams.set("after", state.after);
  const payload = await providerJson(url, token, {
    headers: { "User-Agent": "web:bento.surf.social-insights:v1.0 (by /u/bentosurf)" },
  });
  const children = Array.isArray(payload.data?.children) ? payload.data.children.slice(0, 25) : [];
  const items = children.flatMap(({ data: item }: any): ProviderContentInsight[] => {
    const publishedAt = new Date(Number(item.created_utc) * 1_000);
    if (!item.name && !item.id) return [];
    if (!Number.isFinite(publishedAt.getTime())) return [];
    return [
      {
        remotePostId: String(item.name || item.id),
        remotePostUrl: item.permalink ? `https://www.reddit.com${item.permalink}` : null,
        contentType: item.is_video
          ? "video"
          : item.post_hint === "image"
            ? "image"
            : item.is_self
              ? "text"
              : "link",
        caption: item.title || item.selftext || null,
        thumbnailUrl:
          typeof item.thumbnail === "string" && item.thumbnail.startsWith("http")
            ? item.thumbnail
            : null,
        publishedAt: publishedAt.toISOString(),
        views: null,
        impressions: null,
        reach: null,
        engagements: sum(count(item.score), count(item.num_comments)),
        likes: null,
        comments: count(item.num_comments),
        shares: null,
        saves: null,
      },
    ];
  });
  const next = typeof payload.data?.after === "string" ? payload.data.after : null;
  return { items, nextState: next ? { after: next } : null };
}

export async function fetchSocialContentInsightsPage(
  connection: any,
  token: string,
  cursor?: string | null,
  trackArchive = false,
): Promise<SocialContentInsightsPage> {
  const provider = connection.provider as SocialProvider;
  const state = decodeCursor(provider, cursor);
  const completedPages = Number.isSafeInteger(state.budgetPage) ? Number(state.budgetPage) : 0;
  const pageLimit = connection.initialImportComplete
    ? 1
    : provider === "twitter" && twitterApiIoEnabled()
      ? 2
      : 5;
  if (completedPages >= pageLimit) return { content: [], nextCursor: null };
  let page: ProviderPage = { items: [], nextState: null };
  if (provider === "instagram") page = await fetchInstagram(connection, token, state);
  else if (provider === "facebook") page = await fetchFacebook(connection, token, state);
  else if (provider === "threads") page = await fetchThreads(connection, token, state);
  else if (provider === "tiktok") page = await fetchTikTok(connection, token, state);
  else if (provider === "linkedin") page = await fetchLinkedIn(connection, token, state);
  else if (provider === "twitter") page = await fetchTwitter(connection, token, state);
  else if (provider === "youtube") page = await fetchYouTube(connection, token, state);
  else if (provider === "reddit") page = await fetchReddit(connection, token, state);
  const nextState =
    page.nextState && Object.entries(page.nextState).some(([key, value]) => state[key] !== value)
      ? page.nextState
      : null;
  const fetchedAt = new Date().toISOString();
  return {
    content: page.items.map((item) => ({
      ...item,
      connectionId: connection.id,
      provider,
      fetchedAt,
    })),
    ...(trackArchive && {
      archiveCursor: encodeCursor(provider, nextState && { ...nextState, budgetPage: 1 }),
    }),
    nextCursor: encodeCursor(
      provider,
      nextState && completedPages + 1 < pageLimit
        ? { ...nextState, budgetPage: completedPages + 1 }
        : null,
    ),
  };
}

export async function fetchSocialContentInsights(
  connection: any,
  token: string,
): Promise<SocialContentInsight[]> {
  const content: SocialContentInsight[] = [];
  let cursor: string | null = null;
  // Compatibility for callers being migrated to durable page-by-page queue processing.
  for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
    const page = await fetchSocialContentInsightsPage(connection, token, cursor);
    content.push(...page.content);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return content;
}

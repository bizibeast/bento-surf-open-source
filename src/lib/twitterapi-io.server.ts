/* eslint-disable @typescript-eslint/no-explicit-any -- External API responses are normalized here. */
import {
  ProviderBudgetError,
  reserveProviderUsage,
  xAnalyticsReadsEnabled,
} from "./provider-budget.server";
import { ProviderError } from "./social-provider-error";
import { readResponseText } from "./request-security.server";

export function twitterApiIoEnabled() {
  return process.env.X_ANALYTICS_PROVIDER === "twitterapi_io";
}

async function readTwitterApiIo(path: string, params: Record<string, string>) {
  if (!xAnalyticsReadsEnabled()) throw new ProviderBudgetError("x_analytics_read_units");
  const key = process.env.TWITTERAPI_IO_API_KEY?.trim();
  if (!key)
    throw new ProviderError(
      "X analytics provider key is not configured.",
      "analytics_configuration",
      false,
    );
  const url = new URL(path, "https://api.twitterapi.io");
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  // One unit reserves $0.01 from the existing shared $50 ceiling. A bounded
  // 20-tweet page costs at most $0.003; a single profile costs $0.00018.
  // Failed calls consume the reservation too. There is no paid fallback.
  await reserveProviderUsage("x_analytics_read_units", 1);
  const response = await fetch(url, {
    headers: { "X-API-Key": key, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const raw = await readResponseText(response, 2 * 1024 * 1024);
  let payload: any;
  try {
    payload = JSON.parse(raw);
  } catch {
    payload = null;
  }
  if (
    !response.ok ||
    !payload ||
    payload.status !== "success" ||
    (payload.code != null && payload.code !== 0)
  ) {
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new ProviderError(
      response.status === 402
        ? "TwitterAPI.io has insufficient credits. Saved X analytics remain available."
        : `TwitterAPI.io analytics request failed (HTTP ${response.status}).`,
      "analytics_provider_error",
      response.status === 429 || response.status >= 500,
      response.status,
      response.status === 429 ? Math.max(6, Number.isFinite(retryAfter) ? retryAfter : 6) : null,
    );
  }
  return payload;
}

function accountId(value: string) {
  if (!/^\d{1,30}$/.test(value)) throw new Error("Invalid connected X account ID.");
  return value;
}

export async function fetchTwitterApiIoProfile(id: string) {
  const payload = await readTwitterApiIo("/twitter/user/batch_info_by_ids", {
    userIds: accountId(id),
  });
  const user = Array.isArray(payload.users)
    ? payload.users.find((user: any) => user.id === id)
    : null;
  if (!user)
    throw new ProviderError(
      "TwitterAPI.io did not return the connected X account.",
      "analytics_account_missing",
      false,
    );
  return {
    followers_count: user.followers,
    following_count: user.following,
    tweet_count: user.statusesCount,
  };
}

/** Adapt public metrics to the same normalization used for X's official API. */
export async function fetchTwitterApiIoTimeline(id: string, cursor?: string) {
  accountId(id);
  if (cursor && (cursor.length > 2048 || /:\/\/|access_token|bearer\s/i.test(cursor)))
    throw new Error("Invalid X analytics cursor.");
  const payload = await readTwitterApiIo("/twitter/user/last_tweets", {
    userId: id,
    includeReplies: "false",
    ...(cursor ? { cursor } : {}),
  });
  if (!Array.isArray(payload.data?.tweets) || payload.data.tweets.length > 20)
    throw new ProviderError(
      "TwitterAPI.io returned an invalid timeline page.",
      "analytics_payload",
      false,
    );
  const media: any[] = [];
  const seen = new Set<string>();
  const data = payload.data.tweets.flatMap((tweet: any) => {
    if (
      tweet.author?.id !== id ||
      tweet.isReply ||
      tweet.isRetweet ||
      tweet.retweeted_tweet ||
      !/^\d{1,30}$/.test(tweet.id || "") ||
      !Number.isFinite(Date.parse(tweet.createdAt || "")) ||
      seen.has(tweet.id)
    )
      return [];
    seen.add(tweet.id);
    const attachments = Array.isArray(tweet.extendedEntities?.media)
      ? tweet.extendedEntities.media
      : [];
    const keys = attachments.map((asset: any, index: number) => {
      const mediaKey = `${tweet.id}:${index}`;
      media.push({
        media_key: mediaKey,
        type: asset.type,
        url: asset.media_url_https,
        preview_image_url: asset.media_url_https,
        variants: asset.video_info?.variants,
        duration_ms: asset.video_info?.duration_millis,
      });
      return mediaKey;
    });
    return [
      {
        id: tweet.id,
        text: tweet.text,
        created_at: new Date(tweet.createdAt).toISOString(),
        attachments: { media_keys: keys },
        public_metrics: {
          like_count: tweet.likeCount,
          reply_count: tweet.replyCount,
          retweet_count: tweet.retweetCount,
          quote_count: tweet.quoteCount,
          bookmark_count: tweet.bookmarkCount,
          impression_count: tweet.viewCount,
        },
      },
    ];
  });
  const next =
    payload.has_next_page === true &&
    typeof payload.next_cursor === "string" &&
    payload.next_cursor &&
    payload.next_cursor !== cursor
      ? payload.next_cursor
      : null;
  return { data, includes: { media }, meta: { next_token: next } };
}

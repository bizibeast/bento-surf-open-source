import { z } from "zod";
import { readResponseText } from "./request-security.server";

import { id, postId, operation, market } from "./meta-operation";
type Platform = "Threads" | "Facebook" | "Instagram";
const item = z.object({
  id: postId,
  text: z.string().nullish(),
  message: z.string().nullish(),
  caption: z.string().nullish(),
  username: z.string().optional(),
  is_published: z.boolean().optional(),
  from: z.object({ id }).optional(),
  timestamp: z.string().optional(),
  created_time: z.string().optional(),
  media_type: z.string().optional(),
  hide_status: z.string().optional(),
  permalink: z.string().optional(),
  permalink_url: z.string().optional(),
});
export class MetaResponseError extends Error {}
const rows = z.object({ data: z.array(item) });
async function request(
  url: URL,
  token: string,
  fetcher: typeof fetch,
  method = "GET",
  body?: URLSearchParams,
) {
  const r = await fetcher(url.toString(), {
    method,
    // Workers rejects redirect: "error". Reject 3xx via the response.ok check below.
    redirect: "manual",
    headers: { Authorization: "Bearer " + token },
    body,
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) {
    const code = await readResponseText(r, 16384)
      .then((text) => JSON.parse(text)?.error?.code)
      .catch(() => null);
    throw new MetaResponseError(
      "Meta returned HTTP " +
        r.status +
        (Number.isSafeInteger(code) ? " (code " + code + ")" : "") +
        ".",
    );
  }
  return JSON.parse(await readResponseText(r, 1024 * 1024)) as unknown;
}
function urlFor(platform: Platform, path: string, fields: string) {
  const url = new URL(
    platform === "Threads"
      ? "https://graph.threads.com/v1.0/" + path
      : "https://graph.facebook.com/v25.0/" + path,
  );
  if (fields) url.search = new URLSearchParams({ fields, limit: "25" }).toString();
  return url;
}
export async function manageConnectedPosts(
  platform: Platform,
  account: string,
  token: string,
  op: z.infer<typeof operation>,
  fetcher: typeof fetch = fetch,
) {
  id.parse(account);
  operation.parse(op);
  if (!token) throw new Error("Authorization required.");
  const get = (path: string, fields: string) =>
    request(urlFor(platform, path, fields), token, fetcher);
  // Re-read the authenticated account's own published list before every mutation.
  // Never accept an arbitrary ID, public discovery result or supplied URL as authority.
  let source: unknown;
  if (platform === "Instagram") {
    const link = z
      .object({ instagram_business_account: z.object({ id }) })
      .parse(
        await request(
          new URL(
            "https://graph.facebook.com/v25.0/" +
              account +
              "?fields=instagram_business_account%7Bid%7D",
          ),
          token,
          fetcher,
        ),
      );
    source = await get(
      link.instagram_business_account.id + "/media",
      "id,caption,timestamp,media_type,permalink",
    );
  } else if (platform === "Facebook")
    source = await get(
      account + "/posts",
      "id,from,is_published,message,created_time,permalink_url",
    );
  else source = await get("me/threads", "id,text,username,timestamp,permalink,media_type");
  const posts = rows
    .parse(source)
    .data.filter((p) =>
      platform === "Facebook"
        ? p.from?.id === account && p.is_published === true && p.id.startsWith(account + "_")
        : /^\d+$/.test(p.id),
    );
  const present = (p: z.infer<typeof item>) => {
    const link = p.permalink || p.permalink_url;
    const valid =
      link && /^https:\/\/(www\.)?(threads\.(com|net)|instagram\.com|facebook\.com)\//i.test(link);
    return {
      id: p.id,
      text: p.text || p.message || p.caption || p.media_type || "Media post",
      author: p.username || null,
      date: p.timestamp || p.created_time || null,
      url: valid ? link : null,
      carousel: p.media_type === "CAROUSEL_ALBUM",
      hidden: p.hide_status === "HIDDEN",
      canModerate: ["HIDDEN", "NOT_HUSHED", "UNHUSHED"].includes(p.hide_status || ""),
    };
  };
  if (op.action === "list") return posts.map(present);
  if (!posts.some((p) => p.id === op.postId)) throw new Error("Post is outside this account.");
  if (op.action === "delete") {
    const result = await request(urlFor(platform, op.postId, ""), token, fetcher, "DELETE");
    if (platform === "Facebook" && result === true) return [];
    const ok = z.object({ success: z.literal(true), deleted_id: id.optional() }).parse(result);
    if (platform !== "Facebook" && ok.deleted_id !== op.postId)
      throw new Error("Deletion not confirmed.");
    return [];
  }
  if (platform !== "Threads") throw new Error("Threads required.");
  const replies = rows
    .parse(await get(op.postId + "/replies", "id,text,username,timestamp,hide_status,permalink"))
    .data.map(present);
  if (op.action === "replies") return replies;
  const reply = replies.find((r) => r.id === op.replyId);
  if (!reply?.canModerate || reply.hidden === op.hide) throw new Error("Reply state changed.");
  const result = await request(
    urlFor(platform, op.replyId + "/manage_reply", ""),
    token,
    fetcher,
    "POST",
    new URLSearchParams({ hide: String(op.hide) }),
  );
  z.object({ success: z.literal(true) }).parse(result);
  return [];
}

export async function trendingTopics(
  country: z.infer<typeof market>,
  token: string,
  fetcher: typeof fetch = fetch,
) {
  const url = new URL("https://graph.threads.com/v1.0/trending_topics");
  url.searchParams.set("country_code", market.parse(country));
  const payload = await request(url, token.trim(), fetcher);
  const shape = z.object({
    trends: z.array(
      z.object({
        title: z.string().min(1),
        description: z.string().nullish(),
        trend_id: z.union([z.string(), z.number()]).nullish(),
      }),
    ),
  });
  const parsed = shape.safeParse(payload);
  if (parsed.success) return parsed.data.trends;
  const nested = z.object({ data: z.array(shape) }).safeParse(payload);
  if (nested.success) return nested.data.data.flatMap((group) => group.trends);
  throw new MetaResponseError("Threads returned an unexpected topic format.");
}

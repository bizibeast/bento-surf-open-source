import {
  assignedJson,
  decode,
  observedCount,
  record,
  publicCreatorMetadata,
} from "./content-source-enrichment";
import { publicSourceUrl } from "./content-source-media";
import { readResponseText } from "./request-security.server";
import type { ContentSourceItem } from "./content-sources.server";
import type { Subject } from "./discover-interest";
import { sourcePublishedWithin } from "./content-source-recency";
import { evaluateDiscoverQuality } from "./content-discover-quality";

import { educators, type Channel } from "./discover-people";
// Channel identities only. Videos, publish times and counters come from the publisher.
export const channels: Channel[] = [
  { handle: "TheoreticallyMedia", id: "UC9Ryt3XOGYBoAJVsBHNGDzA", topics: ["ai", "video"] },
  { handle: "mreflow", id: "UChpleBmo18P08aKCIgti38g", topics: ["ai", "automation"] },
  { handle: "Fireship", id: "UCsBjURrPoezykLs9EqgamOA", topics: ["coding"] },
  { handle: "OpenAI", id: "UCXZCJLdBC09xxGZ6gcdrc6A", topics: ["ai", "automation", "coding"] },
  { handle: "vidIQ", id: "UCZLFu8bHbwtnIgWLg5UtINw", topics: ["video", "distribution"] },
  { handle: "ycombinator", id: "UCcefcZRL2oaA_uBNeo5UOWg", topics: ["startups"] },
  { handle: "anthropic-ai", id: "UCrDwWp7EBBv4NwvScIpBDOA", topics: ["ai", "coding"] },
  { handle: "CuriousRefuge", id: "UClnFtyUEaxQOCd1s5NKYGFA", topics: ["video"] },
];
export function channelAudience(html: string, channel: string) {
  const data = assignedJson(html, "ytInitialData");
  if (record(record(data.metadata).channelMetadataRenderer).externalId !== channel) return null;
  const header = JSON.stringify(data.header || {}).slice(0, 75000);
  const match = header.match(
    /"(?:accessibilityLabel|content|simpleText)"\s*:\s*"([\d,.]+)\s*(thousand|million|billion|[kmb])? subscribers?\b/i,
  );
  if (!match) return null;
  return observedCount(
    match[1] +
      (match[2] || "")
        .toLowerCase()
        .replace("thousand", "k")
        .replace("million", "m")
        .replace("billion", "b"),
  );
}
export function channelVideos(
  xml: string,
  channel: string,
  followers: number | null,
  now: Date,
): ContentSourceItem[] {
  const get = (block: string, key: string) =>
    decode(
      block.match(new RegExp("<" + key + ">([\\s\\S]*?)</" + key + ">", "i"))?.[1] || "",
    ).trim();
  const authorUrl = "https://www.youtube.com/channel/" + channel;
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].slice(0, 15).flatMap(([, entry]) => {
    const id = get(entry, "yt:videoId"),
      title = get(entry, "title"),
      publishedAt = get(entry, "published");
    if (
      !/^[\w-]{11}$/.test(id) ||
      !title ||
      get(entry, "yt:channelId") !== channel ||
      get(entry, "uri") !== authorUrl ||
      !sourcePublishedWithin(publishedAt, now.getTime())
    )
      return [];
    const views = observedCount(entry.match(/<media:statistics\b[^>]*\bviews="(\d+)"/i)?.[1]);
    const item: ContentSourceItem = {
      kind: "youtube",
      platform: "YouTube",
      sourceName: "YouTube",
      title,
      summary: get(entry, "media:description")
        .split(/\n\s*\n/)[0]
        .slice(0, 600),
      author: get(entry, "name"),
      authorUrl,
      canonicalUrl: entry.includes("/shorts/" + id + '"')
        ? "https://www.youtube.com/shorts/" + id
        : "https://www.youtube.com/watch?v=" + id,
      mediaType: "video",
      thumbnailUrl: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
      publishedAt,
      retrievedAt: now.toISOString(),
      stats: { views, followers },
    };
    return evaluateDiscoverQuality(item, now.getTime()).eligible ? [item] : [];
  });
}
export function companyPosts(html: string, slug: string, now: Date): ContentSourceItem[] {
  const profile = "https://www.linkedin.com/company/" + slug;
  const metadata = publicCreatorMetadata(html, profile);
  const followers = metadata.stats?.followers;
  const items: ContentSourceItem[] = [];
  for (const [, script] of html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let graph;
    try {
      graph = record(JSON.parse(script))["@graph"];
    } catch {
      continue;
    }
    if (!Array.isArray(graph)) continue;
    for (const post of graph.slice(0, 30)) {
      if (
        post?.["@type"] !== "SocialMediaPosting" ||
        post.author?.url?.replace(/\/$/, "") !== profile ||
        typeof post.text !== "string" ||
        typeof post.url !== "string" ||
        !post.url.startsWith("https://www.linkedin.com/posts/" + slug + "_") ||
        !/-activity-\d{15,22}-[\w-]+$/.test(post.url)
      )
        continue;
      const counters = [post.interactionStatistic].flat();
      const likes = observedCount(
        counters.find((c) => c?.interactionType?.endsWith("/LikeAction"))?.userInteractionCount,
      );
      const item: ContentSourceItem = {
        kind: "social_search",
        platform: "LinkedIn",
        sourceName: "LinkedIn",
        canonicalUrl: post.url,
        title: String(post.headline || post.text).slice(0, 180),
        summary: post.text.slice(0, 900),
        author: post.author.name,
        authorUrl: profile,
        authorAvatarUrl:
          publicSourceUrl(post.author.image?.url ?? post.author.image) || metadata.authorAvatarUrl,
        publishedAt: post.datePublished,
        retrievedAt: now.toISOString(),
        stats: {
          likes,
          followers,
          comments: observedCount(
            post.commentCount ??
              counters.find((c) => c?.interactionType?.endsWith("/CommentAction"))
                ?.userInteractionCount,
          ),
          shares: observedCount(
            counters.find((c) => c?.interactionType?.endsWith("/ShareAction"))
              ?.userInteractionCount,
          ),
        },
      };
      if (evaluateDiscoverQuality(item, now.getTime()).eligible) items.push(item);
    }
  }
  return items;
}
async function publicRead(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    redirect: "manual",
    signal,
    headers: {
      "Accept-Language": "en-US,en;q=0.9",
      "User-Agent": "Mozilla/5.0 (compatible; BentoSurfBot/1.0; +http://localhost:8080)",
    },
    cf: { cacheTtl: 1800, cacheEverything: true },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Public feed unavailable.");
  }
  return readResponseText(response, 2800000);
}
// Profiles supply candidates only. Require matching public posts and evidence for each.
const profiles: Record<Subject, [string[], string[]]> = {
  growth: [
    ["melrobbins", "jayshetty", "aliabdaal", "mattdavella"],
    ["mindvalley", "headspace"],
  ],
  productivity: [
    ["aliabdaal", "jeffsu", "danmartell", "thomasfrank"],
    ["notionhq", "todoist", "asana"],
  ],
  video: [
    ["capcut", "jordi.koalitic", "canva", "runwayml", "zachking", "premierepro"],
    ["runwayml", "heygen", "canva", "adobe", "elevenlabs", "descript"],
  ],
  automation: [
    ["zapier", "n8n.io", "myaiadvantage", "openai"],
    ["n8n", "zapier", "makehq", "openai"],
  ],
  distribution: [
    ["vidiq", "latermedia", "hootsuite", "canva", "hubspot"],
    ["hubspot", "hootsuite", "buffer", "canva"],
  ],
  coding: [
    ["everydeveloper", "github", "microsoftdeveloper", "thecodercoder"],
    ["github", "vercel", "cursorai", "microsoft"],
  ],
  startups: [
    ["ycombinator", "shopify", "hubspot"],
    ["y-combinator", "shopify", "stripe"],
  ],
  ai: [
    ["openai", "google", "perplexity_ai", "rileybrown.ai", "anthropicai", "adobefirefly"],
    ["openai", "anthropicresearch", "googledeepmind", "huggingface", "perplexity-ai", "elevenlabs"],
  ],
};
export function publisherHandles(
  weights: Map<Subject, number>,
  network: 0 | 1,
  now: Date,
  suggestions: string[] = [],
) {
  const subjects = [...weights].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const day = Math.floor(now.getTime() / 86400000);
  const handles = new Set<string>();
  for (const url of suggestions) {
    const handle = (
      network === 0
        ? /^https:\/\/(?:www\.)?tiktok\.com\/@([\w.]{1,40})\/?$/i
        : /^https:\/\/(?:www\.)?linkedin\.com\/company\/([\w-]{1,80})\/?$/i
    ).exec(url)?.[1];
    if (handle) handles.add(handle.toLowerCase());
    if (handles.size === 3) break;
  }
  // Individual educators complement brand feeds for practical AI and video topics.
  if (network === 0 && weights.has("growth")) handles.add("melrobbins");
  if (network === 0 && weights.has("productivity")) handles.add("aliabdaal");
  if (network === 0 && weights.has("ai")) {
    for (const name of [
      "rileybrown.ai",
      "matty_mctech",
      "mkbhd",
      "google",
      "mrwhosetheboss",
      "openai",
    ])
      handles.add(name);
  }
  if (network === 0 && weights.has("video")) {
    for (const name of ["jordi.koalitic", "zachking", "canva"]) handles.add(name);
  }
  // First take one from each strong interest, then rotate the rest daily.
  for (let round = 0; round < 6; round++) {
    for (const [subject] of subjects) {
      const pool = profiles[subject][network];
      if (round >= pool.length) continue;
      handles.add(pool[round === 0 ? 0 : 1 + ((day + round - 1) % (pool.length - 1))]);
      if (handles.size >= (network === 0 ? 16 : 10)) return [...handles];
    }
  }
  return [...handles];
}
export function channelPhoto(html: string, id: string) {
  const metadata = record(
    record(assignedJson(html, "ytInitialData").metadata).channelMetadataRenderer,
  );
  if (metadata.externalId !== id) return null;
  const thumbnails = record(metadata.avatar).thumbnails;
  return Array.isArray(thumbnails) ? publicSourceUrl(record(thumbnails[0]).url) : null;
}
export function channelsForInterests(weights: Map<Subject, number>, now: Date) {
  const topics = [...weights]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key]) => key);
  const chosen = new Map<string, Channel>();
  const pools = topics.map((t) => educators.filter((c) => c.topics.includes(t)));
  const day = Math.floor(now.getTime() / 86400000);
  // Cover each interest before filling further slots from the strongest one.
  for (let i = 0; i < educators.length && chosen.size < 15; i++) {
    for (const pool of pools) {
      if (i >= pool.length) continue;
      const c = pool[i === 0 ? 0 : 1 + ((i - 1 + day) % (pool.length - 1))];
      chosen.set(c.id, c);
      if (chosen.size >= 15) break;
    }
  }
  const others = channels.filter((c) => c.topics.some((t) => topics.includes(t)));
  return [...chosen.values(), ...others.slice(0, Math.max(3, 7 - chosen.size))];
}
export async function publisherPosts(
  weights: Map<Subject, number>,
  now = new Date(),
  suggestions: string[] = [],
) {
  const signal = AbortSignal.timeout(22000);
  const chosen = channelsForInterests(weights, now);
  const results = await Promise.allSettled([
    ...publisherHandles(weights, 0, now, suggestions).map(async (handle) => {
      const { publicCreatorPosts } = await import("./content-source-enrichment.server");
      return (await publicCreatorPosts("https://www.tiktok.com/@" + handle, "TikTok", signal))
        .filter((item) => evaluateDiscoverQuality(item, now.getTime()).eligible)
        .slice(0, 12);
    }),
    ...(weights.has("ai") || weights.has("coding") ? [techConversations(signal)] : []),
    ...chosen.map(async (c) => (await readChannel(c, now, signal)).slice(0, 6)),
    ...publisherHandles(weights, 1, now, suggestions).map(async (slug) =>
      companyPosts(
        await publicRead("https://www.linkedin.com/company/" + slug + "/", signal),
        slug,
        now,
      ).slice(0, 6),
    ),
  ]);
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

// A public industry index supplies permalinks only. Never use its article
// timestamps or popularity as evidence about the linked posts.
export function conversationLinks(html: string) {
  const seen = new Set<string>();
  const rows: { link: string; title: string }[] = [];
  for (const [, link] of html.matchAll(
    /href=["'](https:\/\/x\.com\/\w{1,15}\/status\/\d{15,21})["']/gi,
  )) {
    if (seen.has(link)) continue;
    seen.add(link);
    rows.push({ link, title: "Public post" });
    if (rows.length === 6) break;
  }
  return rows;
}
async function techConversations(signal: AbortSignal) {
  const [{ enrichContentSources }, { socialSearchItems }] = await Promise.all([
    import("./content-source-enrichment.server"),
    import("./content-social-search.server"),
  ]);
  const links = conversationLinks(await publicRead("https://www.techmeme.com/", signal));
  const posts = socialSearchItems({ organic: links }, new Date().toISOString());
  return posts.length ? enrichContentSources(posts, { signal, timeoutMs: 8000 }) : [];
}

async function readChannel(c: Channel, now: Date, signal: AbortSignal) {
  const xml = await publicRead(
    "https://www.youtube.com/feeds/videos.xml?channel_id=" + c.id,
    signal,
  );
  const html = await publicRead("https://www.youtube.com/@" + c.handle + "/videos", signal);
  const authorAvatarUrl = channelPhoto(html, c.id);
  return channelVideos(xml, c.id, channelAudience(html, c.id), now).map((post) => ({
    ...post,
    authorAvatarUrl,
  }));
}

// Continue with new authors first, then remaining videos from the opening
// channels. Keep the day anchored across midnight so rotation cannot skip a batch.
export async function morePublisherPosts(
  weights: Map<Subject, number>,
  platform: string,
  cursor: string | null,
  now: Date,
  signal: AbortSignal,
) {
  const [day, offset] = cursor
    ? cursor.split(":").map(Number)
    : [Math.floor(now.getTime() / 86400000), 0];
  if (!Number.isSafeInteger(day) || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error("Refresh Discover to continue.");
  const anchor = new Date(day * 86400000);
  const jobs: Array<() => Promise<ContentSourceItem[]>> = [];
  if (platform === "all" || platform === "YouTube") {
    const initial = channelsForInterests(weights, anchor);
    const fresh = [...educators, ...channels].filter(
      (c) => !initial.includes(c) && c.topics.some((t) => weights.has(t)),
    );
    for (const c of [...fresh, ...initial])
      jobs.push(async () => (await readChannel(c, now, signal)).slice(initial.includes(c) ? 6 : 0));
  }
  for (const network of [0, 1] as const) {
    if (platform !== "all" && platform !== (network === 0 ? "TikTok" : "LinkedIn")) continue;
    const initial = publisherHandles(weights, network, anchor);
    const rest = [...new Set([...weights.keys()].flatMap((t) => profiles[t][network]))].filter(
      (h) => !initial.includes(h),
    );
    for (const h of rest)
      jobs.push(async () => {
        if (network === 1)
          return companyPosts(
            await publicRead("https://www.linkedin.com/company/" + h + "/", signal),
            h,
            now,
          ).slice(0, 10);
        const { publicCreatorPosts } = await import("./content-source-enrichment.server");
        return (await publicCreatorPosts("https://www.tiktok.com/@" + h, "TikTok", signal)).slice(
          0,
          12,
        );
      });
  }
  const size = 8;
  const batch = jobs.slice(offset, offset + size);
  const results = await Promise.allSettled(batch.map((read) => read()));
  signal.throwIfAborted();
  if (batch.length && results.every((r) => r.status === "rejected"))
    throw new Error("Creator feeds are temporarily unavailable. Please retry.");
  const items = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  return { items, nextCursor: offset + size < jobs.length ? [day, offset + size].join(":") : null };
}

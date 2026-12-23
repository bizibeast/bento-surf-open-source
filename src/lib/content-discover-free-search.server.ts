import { publicSourceUrl, type ContentSourceMedia } from "./content-source-media";
import { readResponseText } from "./request-security.server";
import {
  type fetchSocialSearch,
  discoverPaidSearchEnabled,
  fetchSocialSearchPage,
  socialSearchItems,
  socialSearchPlatforms,
  fetchDiscoverCreatorProfiles,
  socialProfileSearchResults,
} from "./content-social-search.server";
import { dedupeSourceItems, type ContentSourceItem } from "./content-sources.server";
import { sourceFreshnessTier } from "./content-source-recency";
import { reserveProviderUsage } from "./provider-budget.server";
import { enrichContentSources, publicCreatorPosts } from "./content-source-enrichment.server";
import { evaluateDiscoverQuality } from "./content-discover-quality";

type Search = Parameters<typeof fetchSocialSearch>[0];
type Options = NonNullable<Parameters<typeof fetchSocialSearch>[1]> & {
  env?: Record<string, string | undefined>;
  interactiveReadTimeoutMs?: number;
  freeOnly?: boolean;
  matches?: (item: ContentSourceItem) => boolean;
  onVerified?: (items: ContentSourceItem[]) => void;
  enrich?: typeof enrichContentSources;
};
type Row = {
  link: string;
  title: string;
  description?: string;
  published_at?: string;
  thumbnail?: string;
};
const topicsOf = (query: string) =>
  Array.from(
    new Set(
      Array.from(query.matchAll(/"([^"]+)"/g), (match) => match[1])
        .concat(query.includes('"') ? [] : [query])
        .map((term) => term.trim())
        .filter(Boolean),
    ),
  );
async function readJson(url: URL, options: Options, token?: string, body?: object) {
  const timeout = AbortSignal.timeout(options.interactiveReadTimeoutMs ?? 3000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const response = await (options.fetcher || fetch)(url.toString(), {
    signal,
    // Workers rejects redirect: "error". Reject 3xx via the response.ok check below.
    redirect: "manual",
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Public discovery source returned ${response.status}.`);
  }
  return JSON.parse(await readResponseText(response, 1024 * 1024));
}

// Only the outbound permalink and its preview describe the original. The sharing
// account's text, dates, audience and counters belong to a different network.
export async function publicTopicLinks(query: string, options: Options = {}) {
  const tags = topicsOf(query)
    .map((term) => term.replace(/[^\p{L}\p{N}_]/gu, ""))
    .filter(Boolean)
    .slice(0, 2);
  const pages = await Promise.allSettled(
    tags.map(async (tag) => {
      const url = new URL(
        `https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}`,
      );
      url.searchParams.set("limit", "40");
      const statuses = await readJson(url, options);
      if (!Array.isArray(statuses)) throw new Error("Public topic feed unavailable.");
      const rows: Row[] = [];
      for (const status of statuses.slice(0, 40)) {
        if (status?.visibility !== "public" || status.sensitive || status.reblog) continue;
        const card = status.card;
        if (typeof card?.url === "string" && typeof card.title === "string" && card.title.trim())
          rows.push({ link: card.url, title: card.title, description: card.description });
        if (typeof status.content !== "string") continue;
        for (const link of status.content.matchAll(/<a\b[^>]*\bhref="(https:[^"]+)"/gi)) {
          if (link[1] !== card?.url)
            rows.push({ link: link[1].replaceAll("&amp;", "&"), title: "Public post" });
        }
      }
      // Normalize one row at a time so irrelevant domains don't consume the post limit.
      const retrievedAt = new Date().toISOString();
      return rows.flatMap((row) => socialSearchItems({ organic: [row] }, retrievedAt));
    }),
  );
  options.signal?.throwIfAborted();
  if (tags.length && pages.every((page) => page.status === "rejected"))
    throw new Error("Public topic feeds are unavailable.");
  return dedupeSourceItems(
    pages.flatMap((page) => (page.status === "fulfilled" ? page.value : [])),
  );
}

async function searchIndex(input: Search, options: Options): Promise<Row[]> {
  const token = (options.env || process.env).CONTENT_DISCOVER_TAVILY_API_KEY;
  if (!token) return [];
  const domains = [
    ...new Set(Array.from(input.group.matchAll(/site:([a-z0-9.]+)/g), (match) => match[1])),
  ];
  if (!domains.length) return [];
  options.signal?.throwIfAborted();
  await reserveProviderUsage("discover_search_credits");
  options.signal?.throwIfAborted();
  const data = await readJson(new URL("https://api.tavily.com/search"), options, token, {
    query: (input.query || input.group).slice(0, 400),
    include_domains: domains,
    search_depth: "basic",
    auto_parameters: false,
    max_results: 20,
    include_answer: false,
    include_raw_content: false,
    time_range: input.windowDays === 7 ? "week" : "month",
  });
  if (!Array.isArray(data?.results)) throw new Error("Free-tier search is unavailable.");
  return data.results.slice(0, 20).map((row: { url: string; title: string; content: string }) => ({
    link: row.url,
    title: row.title,
    description: row.content,
  }));
}

type MetaPost = {
  permalink?: string;
  text?: string;
  caption?: string;
  timestamp?: string;
  media_type?: string;
  media_url?: string;
  children?: { data?: MetaPost[] };
  thumbnail_url?: string;
  like_count?: number;
  comments_count?: number;
  view_count?: number;
};
function metaAssetUrl(raw?: string) {
  const url = publicSourceUrl(raw);
  if (!url) return null;
  const parsed = new URL(url);
  if (
    !/(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com|threads\.com|threads\.net|fbsbx\.com)$/i.test(
      parsed.hostname,
    ) ||
    parsed.searchParams.has("access_token")
  )
    return null;
  return raw!;
}
export function metaAssets(post: MetaPost): ContentSourceMedia[] {
  const entries =
    Array.isArray(post.children?.data) && post.children.data.length ? post.children.data : [post];
  return entries.slice(0, 20).flatMap((asset): ContentSourceMedia[] => {
    const url = metaAssetUrl(asset.media_url);
    if (!url || !["IMAGE", "VIDEO"].includes(asset.media_type || "")) return [];
    return [
      {
        url,
        type: asset.media_type === "VIDEO" ? "video" : "image",
        thumbnailUrl: metaAssetUrl(asset.thumbnail_url),
      },
    ];
  });
}
// Some public edges permit the media but not expanded children. Only retry
// rejected field sets, never authorization errors, throttling or timeouts.
async function readMetaMedia(url: URL, options: Options, token: string) {
  const base = url.searchParams.get("fields") || "";
  for (const suffix of [",media_url,children{media_type,media_url}", ",media_url"]) {
    const requestUrl = new URL(url);
    requestUrl.searchParams.set("fields", base + suffix);
    try {
      return await readJson(requestUrl, options, token);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "Public discovery source returned 400.")
        throw error;
    }
  }
  return readJson(url, options, token);
}
function metaMedia(
  media: MetaPost[],
  platform: string,
  profile?: { name: string; url: string; followers: number | null },
) {
  const retrievedAt = new Date().toISOString();
  return media.slice(0, 25).flatMap((post) => {
    const caption = post.caption || post.text;
    const assets = metaAssets(post);
    const [item] = socialSearchItems(
      {
        organic: [
          {
            link: post.permalink,
            title: caption || platform + " post",
            description: caption,
            published_at: post.timestamp,
            thumbnail: metaAssetUrl(post.thumbnail_url) || undefined,
          },
        ],
      },
      retrievedAt,
    );
    if (item?.platform !== platform) return [];
    const views = platform === "Instagram" && profile ? observed(post.view_count) : null;
    const likes = observed(post.like_count);
    const comments = observed(post.comments_count);
    return [
      {
        ...item,
        ...(profile ? { author: profile.name, authorUrl: profile.url } : {}),
        media: assets,
        mediaType:
          post.media_type === "CAROUSEL_ALBUM" || assets.length > 1
            ? ("carousel" as const)
            : post.media_type === "VIDEO"
              ? ("video" as const)
              : post.media_type === "IMAGE"
                ? ("image" as const)
                : item.mediaType,
        stats: {
          ...(views !== null ? { views } : {}),
          ...(views && likes !== null && comments !== null
            ? { engagementRate: (likes + comments) / views }
            : {}),
          followers: profile?.followers,
          likes,
          comments,
        },
      },
    ];
  });
}

async function metaSearchBatches<T>(reads: Promise<T[]>[]): Promise<T[]> {
  const settled = await Promise.allSettled(reads);
  const batches = settled.filter((result) => result.status === "fulfilled");
  if (!batches.length) throw new Error("Meta discovery is temporarily unavailable.");
  return batches.flatMap((result) => result.value);
}

async function instagramHashtag(
  input: Pick<Search, "query" | "group">,
  options: Options,
  publish: (items: ContentSourceItem[]) => void,
) {
  const env = options.env || process.env;
  const account = env.INSTAGRAM_BUSINESS_ACCOUNT_ID;
  const token = env.INSTAGRAM_ACCESS_TOKEN;
  const version = env.META_GRAPH_API_VERSION || "v25.0";
  if (
    !input.group.includes("site:instagram.com") ||
    !token ||
    !account ||
    !/^\d+$/.test(account) ||
    !/^v\d+\.\d+$/.test(version)
  )
    return [];
  // Share a fixed list across workspaces to stay within the rolling account-wide limit.
  const defaultTags =
    "ai,aitools,software,design,marketing,startups,startupjourney,fitness,food,travel,beauty,fashion";
  const tags = (env.META_DISCOVER_INSTAGRAM_HASHTAGS ?? defaultTags)
    .toLowerCase()
    .split(",")
    .map((tag) => tag.trim().replace(/^#/, ""))
    .slice(0, 30);
  const tag = topicsOf(input.query)
    .map((topic) => topic.toLowerCase().replace(/[^\p{L}\p{N}_]/gu, ""))
    .find((topic) => topic && tags.includes(topic));
  if (!tag) return [];
  const idLookup = new URL(`https://graph.facebook.com/${version}/ig_hashtag_search`);
  idLookup.search = new URLSearchParams({ user_id: account, q: tag }).toString();
  const result = await readJson(idLookup, options, token);
  const id = result?.data?.[0]?.id;
  if (typeof id !== "string" || !/^\d+$/.test(id)) return [];
  return metaSearchBatches(
    (["top_media", "recent_media"] as const).map(async (edge) => {
      const url = new URL(`https://graph.facebook.com/${version}/${id}/${edge}`);
      url.search = new URLSearchParams({
        user_id: account,
        fields: "permalink,caption,timestamp,media_type,like_count,comments_count",
        limit: "20",
      }).toString();
      const data = await readMetaMedia(url, options, token);
      if (!Array.isArray(data?.data)) throw new Error("Instagram hashtag search unavailable.");
      const items = metaMedia(data.data, "Instagram").map((item) =>
        edge === "top_media"
          ? { ...item, instagramTopHashtag: tag }
          : { ...item, instagramRecentHashtag: tag },
      );
      publish(items);
      return items;
    }),
  );
}

async function threadsSearch(
  input: Pick<Search, "query" | "group">,
  options: Options,
  publish: (items: ContentSourceItem[]) => void,
): Promise<ContentSourceItem[]> {
  const token = (options.env || process.env).THREADS_DISCOVER_ACCESS_TOKEN;
  const topic = topicsOf(input.query)[0]?.slice(0, 100);
  if (!input.group.includes("site:threads.") || !token || !topic) return [];
  return metaSearchBatches(
    (["TOP", "RECENT"] as const).map(async (order) => {
      const url = new URL("https://graph.threads.com/v1.0/keyword_search");
      url.search = new URLSearchParams({
        q: topic,
        search_type: order,
        limit: "25",
        fields: "id,text,username,permalink,timestamp,media_type,thumbnail_url",
      }).toString();
      const data = await readMetaMedia(url, options, token);
      if (!Array.isArray(data?.data)) throw new Error("Threads search unavailable.");
      const items = metaMedia(data.data, "Threads").map((item) =>
        order === "TOP" ? { ...item, threadsTopTopic: topic } : item,
      );
      publish(items);
      return items;
    }),
  );
}

// Interactive results are private to the requesting connection. Never use shared
// feed credentials, paid search, enrichment or the cross-workspace brief cache.
export async function connectedMetaPosts(
  platform: "Instagram" | "Threads" | "Facebook",
  id: string,
  token: string,
  topic: string,
  fetcher: typeof fetch = fetch,
) {
  if (!token || !/^\d+$/.test(id)) throw new Error("Reconnect this account.");
  // Live hashtag lookup needs two sequential reads before the media calls.
  // Keep background feed deadlines separate from a user-initiated lookup.
  const options = { fetcher, interactiveReadTimeoutMs: 10000, signal: AbortSignal.timeout(18000) };
  const query = topic.trim().replace(/^#/, "");
  if (platform === "Facebook") {
    const url = new URL("https://graph.facebook.com/v25.0/" + id + "/posts");
    url.search = new URLSearchParams({
      fields:
        "id,from,is_published,permalink_url,message,created_time,reactions.type(LIKE).limit(0).summary(true),comments.limit(0).summary(true)",
      limit: "20",
    }).toString();
    const data = await readJson(url, options, token);
    if (!Array.isArray(data.data)) throw new Error("Page posts unavailable.");
    return data.data.flatMap(
      (post: {
        from?: { id: string };
        is_published?: boolean;
        permalink_url?: string;
        message?: string;
        created_time?: string;
        reactions?: { summary?: { total_count?: number } };
        comments?: { summary?: { total_count?: number } };
      }): ContentSourceItem[] => {
        if (post.from?.id !== id || post.is_published !== true) return [];
        return socialSearchItems(
          {
            organic: [
              {
                link: post.permalink_url,
                title: post.message || "Page post",
                published_at: post.created_time,
              },
            ],
          },
          new Date().toISOString(),
        )
          .filter((item) => item.platform === "Facebook")
          .map((item) => ({
            ...item,
            stats: {
              likes: observed(post.reactions?.summary?.total_count),
              comments: observed(post.comments?.summary?.total_count),
            },
          }));
      },
    ) as ContentSourceItem[];
  }
  if (!query || query.includes('"') || query.length > 100) throw new Error("Invalid topic.");
  if (platform === "Threads" && query.startsWith("@")) {
    const username = query.slice(1).toLowerCase();
    if (!/^[a-z0-9_.]{1,30}$/.test(username)) throw new Error("Invalid Threads username.");
    const url = new URL("https://graph.threads.com/v1.0/profile_posts");
    url.search = new URLSearchParams({
      username,
      fields: "username,text,permalink,timestamp,media_type",
      limit: "20",
    }).toString();
    const result = await readMetaMedia(url, options, token);
    if (!Array.isArray(result.data)) throw new Error("Threads profile unavailable.");
    const posts = result.data.filter(
      (post: { username?: string }) => post?.username?.toLowerCase() === username,
    );
    const profileUrl = new URL("https://graph.threads.com/v1.0/profile_lookup");
    profileUrl.search = new URLSearchParams({
      username,
      fields: "username,name,profile_picture_url",
    }).toString();
    const profile = posts.length
      ? await readJson(profileUrl, options, token).catch(() => null)
      : null;
    const authorAvatarUrl =
      profile?.username?.toLowerCase() === username
        ? metaAssetUrl(profile.profile_picture_url)
        : null;
    return dedupeSourceItems(
      metaMedia(posts, "Threads").map((item) => ({
        ...item,
        author: "@" + username,
        authorAvatarUrl,
      })),
    );
  }
  if (platform === "Threads")
    return dedupeSourceItems(
      await threadsSearch(
        { group: "site:threads.com", query },
        { ...options, env: { THREADS_DISCOVER_ACCESS_TOKEN: token } },
        () => {},
      ),
    );
  if (!/^[\p{L}\p{N}_]{1,100}$/u.test(query)) throw new Error("Invalid hashtag.");
  const page = new URL("https://graph.facebook.com/v25.0/" + id);
  page.searchParams.set("fields", "instagram_business_account{id}");
  const linked = await readJson(page, options, token);
  const account = linked.instagram_business_account?.id;
  if (typeof account !== "string" || !/^\d+$/.test(account))
    throw new Error("Missing linked account.");
  return dedupeSourceItems(
    await instagramHashtag(
      { group: "site:instagram.com", query },
      {
        ...options,
        env: {
          INSTAGRAM_BUSINESS_ACCOUNT_ID: account,
          INSTAGRAM_ACCESS_TOKEN: token,
          META_DISCOVER_INSTAGRAM_HASHTAGS: query,
        },
      },
      () => {},
    ),
  );
}

function fresh(items: ContentSourceItem[], input: Search) {
  const now = Date.parse(input.publishedBefore || "") || Date.now();
  return items.filter((item) => sourceFreshnessTier(item.publishedAt, now) > 0);
}

/** Share the bounded public feed between the platform groups of a single brief. */
async function discoverCandidates(
  input: Search,
  options: Options,
  sharedLinks?: Promise<ContentSourceItem[]>,
) {
  const platforms = socialSearchPlatforms.filter((source) => input.group.includes(source.group));
  const paidEnabled = !options.freeOnly && discoverPaidSearchEnabled(options.env);
  const creditEnabled =
    !options.freeOnly && Boolean((options.env || process.env).CONTENT_DISCOVER_TAVILY_API_KEY);
  const qualified = (item: ContentSourceItem) =>
    evaluateDiscoverQuality(item).eligible && (!options.matches || options.matches(item));
  const reported = new Set<string>();
  const publish = (candidates: ContentSourceItem[]) => {
    if (!options.onVerified || options.signal?.aborted) return;
    const verified = candidates.filter(
      (item) => !reported.has(item.canonicalUrl) && qualified(item),
    );
    if (!verified.length) return;
    verified.forEach((item) => reported.add(item.canonicalUrl));
    options.onVerified(verified);
  };
  const native = await Promise.allSettled([
    threadsSearch(input, options, publish),
    instagramHashtag(input, options, publish),
    sharedLinks || publicTopicLinks(input.query, options),
  ]);
  let failure = native.some((page) => page.status === "rejected");
  let items: ContentSourceItem[] = [];
  const add = async (batch: ContentSourceItem[], verify: boolean) => {
    options.signal?.throwIfAborted();
    const candidates = fresh(dedupeSourceItems(batch), input).filter((item) =>
      platforms.some((p) => p.platform === item.platform),
    );
    if (verify) {
      const subset = platforms.flatMap((p) =>
        candidates.filter((item) => item.platform === p.platform && !qualified(item)).slice(0, 2),
      );
      const checked = subset.length
        ? await (options.enrich || enrichContentSources)(subset, {
            signal: options.signal,
            timeoutMs: 3500,
          })
        : [];
      items = dedupeSourceItems([...items.filter(qualified), ...checked, ...items, ...candidates]);
    } else items = dedupeSourceItems([...items, ...candidates]);
    publish(items);
  };
  const uncovered = () =>
    platforms.filter((p) => !items.some((item) => item.platform === p.platform && qualified(item)));
  await add(
    native.flatMap((page) => (page.status === "fulfilled" ? page.value : [])),
    creditEnabled || paidEnabled,
  );
  let missing = uncovered();
  if (missing.length && creditEnabled) {
    try {
      const rows = await searchIndex(
        { ...input, group: missing.map((p) => p.group).join(" OR ") },
        options,
      );
      await add(socialSearchItems({ organic: rows }, new Date().toISOString()), paidEnabled);
    } catch {
      failure = true;
    }
    missing = uncovered();
  }
  options.signal?.throwIfAborted();
  return {
    items,
    failure,
    fallback:
      paidEnabled && missing.length
        ? { ...input, group: missing.map((p) => p.group).join(" OR ") }
        : null,
  };
}

export async function freeFirstDiscoverPage(
  input: Search,
  options: Options = {},
  sharedLinks?: Promise<ContentSourceItem[]>,
) {
  // An offset belongs to a paid search that already exhausted its free sources.
  if (input.start && options.freeOnly) throw new Error("Continue this search manually.");
  if (input.start) return fetchSocialSearchPage(input, options);
  const { items, failure, fallback } = await discoverCandidates(input, options, sharedLinks);
  if (fallback) {
    try {
      const page = await fetchSocialSearchPage(fallback, options);
      return { items: dedupeSourceItems([...items, ...page.items]), nextOffset: page.nextOffset };
    } catch (error) {
      if (!items.length) throw error;
    }
  }
  if (!items.length && failure)
    throw new Error("Free discovery sources are temporarily unavailable.");
  return { items, nextOffset: null };
}
export async function freeFirstDiscoverSearch(
  input: Search,
  options: Options = {},
  sharedLinks?: Promise<ContentSourceItem[]>,
) {
  return (await freeFirstDiscoverPage(input, options, sharedLinks)).items;
}

async function wikidataProfiles(
  input: Parameters<typeof fetchDiscoverCreatorProfiles>[0],
  options: Options = {},
) {
  // Wikidata links the named entity to its public accounts. An exact article title
  // avoids manufacturing handles or equating people with a similar display name.
  const url = new URL("https://www.wikidata.org/w/api.php");
  const lang = /^[a-z]{2}$/.test(input.language) ? input.language : "en";
  url.search = new URLSearchParams({
    action: "wbgetentities",
    sites: lang + "wiki",
    titles: input.name,
    props: "claims|labels|descriptions",
    languages: lang,
    format: "json",
  }).toString();
  const payload = await readJson(url, options).catch(() => null);
  options.signal?.throwIfAborted();
  const profiles: Row[] = [];
  const prefixes = {
    P2013: "https://www.facebook.com/",
    P2003: "https://www.instagram.com/",
    P2002: "https://www.x.com/",
    P7085: "https://www.tiktok.com/@",
    P2397: "https://www.youtube.com/channel/",
  };
  for (const entity of Object.values(payload?.entities || {}) as Array<{
    labels?: Record<string, { value: string }>;
    descriptions?: Record<string, { value: string }>;
    claims?: Record<string, Array<{ rank: string; mainsnak?: { datavalue?: { value?: string } } }>>;
  }>) {
    const title = entity.labels?.[lang]?.value;
    if (title?.toLowerCase() !== input.name.toLowerCase()) continue;
    for (const [property, prefix] of Object.entries(prefixes)) {
      const claim = entity.claims?.[property]?.find((entry) => entry.rank !== "deprecated");
      const handle = claim?.mainsnak?.datavalue?.value;
      if (handle && /^[\w.-]{1,64}$/.test(handle))
        profiles.push({
          title,
          link: prefix + handle,
          description: entity.descriptions?.[lang]?.value,
        });
    }
  }
  return socialProfileSearchResults({ organic: profiles });
}

export async function publicSearchLeads(
  query: string,
  name: string | undefined,
  language: string,
  options: Options,
  platform?: string,
) {
  if (!name) return publicTopicLinks(query, options);
  const budget = AbortSignal.timeout(4000);
  const signal = options.signal ? AbortSignal.any([budget, options.signal]) : budget;
  const creator = async () => {
    const profiles = await wikidataProfiles({ name, language, region: "" }, { ...options, signal });
    const ordered = ["TikTok", "Instagram", "X", "Facebook", "YouTube"];
    const selected = profiles
      .filter((p) => (platform ? p.platform === platform : ordered.includes(p.platform)))
      .sort((a, b) => ordered.indexOf(a.platform) - ordered.indexOf(b.platform))
      .slice(0, 2);
    const results = await Promise.allSettled(
      selected.map(async (p) => {
        const native = await metaCreatorPosts(p.profileUrl, p.platform, {
          ...options,
          signal,
        }).catch(() => []);
        return native.length
          ? native
          : publicCreatorPosts(p.profileUrl, p.platform, signal, options.fetcher);
      }),
    );
    return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  };
  const [links, profiles] = await Promise.allSettled([publicTopicLinks(query, options), creator()]);
  options.signal?.throwIfAborted();
  const items = profiles.status === "fulfilled" ? profiles.value : [];
  if (links.status === "rejected" && !items.length) throw links.reason;
  return dedupeSourceItems([...items, ...(links.status === "fulfilled" ? links.value : [])]);
}

export async function freeFirstCreatorProfiles(
  input: Parameters<typeof fetchDiscoverCreatorProfiles>[0],
  options: Options = {},
) {
  let matched = await wikidataProfiles(input, options);
  if (!matched.length && (options.env || process.env).CONTENT_DISCOVER_TAVILY_API_KEY) {
    const rows = await searchIndex(
      {
        ...input,
        query: input.name,
        group:
          "site:instagram.com OR site:x.com OR site:tiktok.com OR site:youtube.com OR site:linkedin.com",
      },
      options,
    ).catch(() => []);
    options.signal?.throwIfAborted();
    matched = socialProfileSearchResults({ organic: rows }).filter((profile) =>
      profile.name.toLowerCase().includes(input.name.toLowerCase()),
    );
  }
  return matched.length || !discoverPaidSearchEnabled(options.env)
    ? matched
    : fetchDiscoverCreatorProfiles(input, options);
}

export async function searchFacebookPages(query: string, options: Options = {}) {
  const env = options.env || process.env;
  const version = env.META_GRAPH_API_VERSION || "v25.0";
  const term = query.trim();
  if (term.length < 2 || term.length > 100)
    throw new Error("Enter a Page name between 2 and 100 characters.");
  if (!env.META_DISCOVER_PAGE_APP_TOKEN || !/^v\d+\.\d+$/.test(version))
    throw new Error("Facebook Page search is unavailable. You can still paste a Page URL.");
  const endpoint = new URL(`https://graph.facebook.com/${version}/pages/search`);
  endpoint.search = new URLSearchParams({ q: term, fields: "id,name", limit: "10" }).toString();
  const data = await readJson(endpoint, options, env.META_DISCOVER_PAGE_APP_TOKEN);
  if (!Array.isArray(data?.data)) throw new Error("Facebook Page search is unavailable.");
  const pages = new Map<string, { id: string; name: string; profileUrl: string }>();
  for (const row of data.data.slice(0, 10)) {
    if (
      typeof row?.id !== "string" ||
      !/^\d{1,30}$/.test(row.id) ||
      typeof row.name !== "string" ||
      !row.name.trim()
    )
      continue;
    pages.set(row.id, {
      id: row.id,
      name: row.name.slice(0, 120),
      profileUrl: `https://www.facebook.com/profile.php?id=${row.id}`,
    });
  }
  return [...pages.values()];
}

/** Deployment credentials are dedicated to reading public data, never taken from a workspace. */
export async function metaCreatorPosts(
  profileUrl: string,
  platform: string,
  options: Options = {},
): Promise<ContentSourceItem[]> {
  const env = options.env || process.env;
  const profile = new URL(profileUrl);
  if (
    profile.protocol !== "https:" ||
    profile.hostname.toLowerCase().replace(/^www\./, "") !==
      ({ Instagram: "instagram.com", Facebook: "facebook.com" } as Record<string, string>)[platform]
  )
    return [];
  const handle = profile.pathname.slice(1).replace(/\/$/, "");
  const version = env.META_GRAPH_API_VERSION || "v25.0";
  if (!/^v\d+\.\d+$/.test(version)) return [];
  const retrievedAt = new Date().toISOString();
  if (
    platform === "Instagram" &&
    /^[\w.]{1,30}$/.test(handle) &&
    env.INSTAGRAM_ACCESS_TOKEN &&
    /^\d+$/.test(env.INSTAGRAM_BUSINESS_ACCOUNT_ID || "")
  ) {
    const url = new URL(
      `https://graph.facebook.com/${version}/${env.INSTAGRAM_BUSINESS_ACCOUNT_ID}`,
    );
    url.searchParams.set(
      "fields",
      `business_discovery.username(${handle}){username,followers_count,media.limit(20){permalink,caption,timestamp,media_type,like_count,comments_count,view_count,thumbnail_url}}`,
    );
    const data = (await readJson(url, options, env.INSTAGRAM_ACCESS_TOKEN))?.business_discovery;
    if (data?.username?.toLowerCase() !== handle.toLowerCase() || !Array.isArray(data.media?.data))
      return [];
    return metaMedia(data.media.data, platform, {
      name: handle,
      url: profileUrl,
      followers: observed(data.followers_count),
    });
  }
  // Only an operator-provided app token for the approved Page Public Content Access
  // feature belongs here. Reading published Page posts excludes managed drafts.
  const pageId = handle === "profile.php" ? profile.searchParams.get("id") || "" : handle;
  if (
    platform === "Facebook" &&
    env.META_DISCOVER_PAGE_APP_TOKEN &&
    /^[\w.-]{1,80}$/.test(pageId)
  ) {
    const url = new URL(`https://graph.facebook.com/${version}/${pageId}`);
    url.searchParams.set(
      "fields",
      "id,name,followers_count,posts.limit(20){from,permalink_url,message,created_time,is_published,reactions.type(LIKE).limit(0).summary(true).as(post_likes),comments.limit(0).summary(true)}",
    );
    const data = await readJson(url, options, env.META_DISCOVER_PAGE_APP_TOKEN);
    if (
      !data?.id ||
      (/^\d+$/.test(pageId) && data.id !== pageId) ||
      !Array.isArray(data.posts?.data)
    )
      return [];
    return data.posts.data
      .slice(0, 20)
      .flatMap(
        (post: {
          from?: { id: string };
          is_published?: boolean;
          post_likes?: { summary?: { total_count?: number } };
          comments?: { summary?: { total_count?: number } };
          permalink_url: string;
          message?: string;
          created_time?: string;
        }) =>
          post.from?.id !== data.id || post.is_published !== true
            ? []
            : socialSearchItems(
                {
                  organic: [
                    {
                      link: post.permalink_url,
                      title: post.message || "Facebook Page post",
                      description: post.message,
                      published_at: post.created_time,
                    },
                  ],
                },
                retrievedAt,
              )
                .filter((item) => item.platform === platform)
                .map((item) => ({
                  ...item,
                  author: data.name,
                  authorUrl: profileUrl,
                  stats: {
                    followers: observed(data.followers_count),
                    likes: observed(post.post_likes?.summary?.total_count),
                    comments: observed(post.comments?.summary?.total_count),
                  },
                })),
      );
  }
  return [];
}
function observed(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export async function freeTrackedCandidates(input: Search, platform: string, options: Options) {
  const rows = await searchIndex(input, options);
  return fresh(socialSearchItems({ organic: rows }, new Date().toISOString()), input).filter(
    (item) => item.platform === platform,
  );
}

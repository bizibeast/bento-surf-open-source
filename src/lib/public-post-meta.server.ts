import { discoverPostKey } from "./content-discover-identity";
import { metaCreatorPosts } from "./content-discover-free-search.server";
import {
  readInstagramBusinessDiscoveryPost,
  readFacebookPagePost,
  resolveFacebookPageId,
  type PlatformPostStats,
} from "./post-stats-platform-api";
import { normalizePublicPostUrl } from "./public-post-stats";

export type PublicMetaEnv = {
  INSTAGRAM_BUSINESS_ACCOUNT_ID?: string;
  INSTAGRAM_ACCESS_TOKEN?: string;
  META_DISCOVER_PAGE_APP_TOKEN?: string;
  META_GRAPH_API_VERSION?: string;
  POST_STATS_META_GRAPH_API_VERSION?: string;
};

/** Only extract a hint from a link already validated as a supported public post. */
export function metaPostOwnerHint(input: string) {
  const source = normalizePublicPostUrl(input);
  if (!source || !["Instagram", "Facebook"].includes(source.platform)) return;
  const url = new URL(input.trim());
  if (source.platform === "Instagram")
    return url.pathname.match(/^\/([\w.]{1,30})\/(?:p|reels?)\//)?.[1];
  if (["/story.php", "/permalink.php"].includes(url.pathname)) {
    const id = url.searchParams.get("id");
    return id && /^\d+$/.test(id) ? id : undefined;
  }
  return url.pathname.match(/^\/([\w.]+)\/(?:posts|videos)\//)?.[1];
}

export async function readPublicMetaPost(
  source: NonNullable<ReturnType<typeof normalizePublicPostUrl>>,
  owner: string,
  env: PublicMetaEnv,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<PlatformPostStats | null> {
  if (
    source.platform === "Instagram" &&
    env.INSTAGRAM_ACCESS_TOKEN &&
    env.INSTAGRAM_BUSINESS_ACCOUNT_ID
  )
    return readInstagramBusinessDiscoveryPost(
      source.url,
      owner,
      env.INSTAGRAM_BUSINESS_ACCOUNT_ID,
      env.INSTAGRAM_ACCESS_TOKEN,
      { fetcher, signal, metaVersion: env.POST_STATS_META_GRAPH_API_VERSION || "v27.0" },
    );
  if (
    source.platform !== "Facebook" ||
    !env.META_DISCOVER_PAGE_APP_TOKEN ||
    !/^[\w.]{1,80}$/.test(owner)
  )
    return null;
  const link = new URL(source.url);
  const postId =
    link.pathname.match(/^\/[\w.]+\/posts\/(\d+)$/)?.[1] ||
    (["/story.php", "/permalink.php"].includes(link.pathname)
      ? link.searchParams.get("story_fbid")
      : null);
  if (postId) {
    const options = { fetcher, signal, metaVersion: env.META_GRAPH_API_VERSION };
    const pageId = await resolveFacebookPageId(
      owner,
      env.META_DISCOVER_PAGE_APP_TOKEN,
      options,
    ).catch(() => null);
    if (pageId)
      return readFacebookPagePost(
        source.url,
        pageId,
        postId,
        env.META_DISCOVER_PAGE_APP_TOKEN,
        options,
      );
    signal.throwIfAborted();
  }
  const posts = await metaCreatorPosts(`https://www.facebook.com/${owner}`, "Facebook", {
    env: {
      META_DISCOVER_PAGE_APP_TOKEN: env.META_DISCOVER_PAGE_APP_TOKEN,
      META_GRAPH_API_VERSION: env.META_GRAPH_API_VERSION,
    },
    signal,
    fetcher,
  });
  const identity = discoverPostKey({ sourceUrl: source.url });
  const post = posts.find((item) => discoverPostKey(item) === identity);
  if (!post) return null;
  const result: PlatformPostStats = { counts: {}, evidence: {} };
  const observedAt = new Date().toISOString();
  for (const key of ["likes", "comments"] as const) {
    const value = post.stats?.[key];
    if (typeof value !== "number") continue;
    result.counts[key] = value;
    result.evidence[key] = {
      kind: "platform_api",
      label: "Facebook public Page",
      precision: "reported",
      observedAt,
      visibility: "public",
      definition:
        key === "likes"
          ? "Like reactions reported for this published Page post."
          : "Comments reported for this published Page post.",
    };
  }
  return result;
}

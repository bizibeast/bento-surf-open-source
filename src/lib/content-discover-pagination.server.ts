import { serverSha256 } from "./server-sha256.server";
import { fetchDiscoverSourcePage } from "./content-discover-source-pages.server";
import {
  readDiscoverPage,
  readDiscoverPageCursor,
  saveDiscoverPage,
  type DiscoverPageSourceState,
} from "./content-discover-page-cache.server";
import { enrichContentSources } from "./content-source-enrichment.server";
import { dedupeSourceItems, type ContentSourceItem } from "./content-sources.server";
import { DISCOVER_PAGE_SIZE, discoverPostKey } from "./content-discover-identity";
import { evaluateDiscoverQuality } from "./content-discover-quality";

export const DISCOVER_PAGE_PLATFORMS = [
  "YouTube",
  "Instagram",
  "TikTok",
  "LinkedIn",
  "X",
  "Threads",
  "Facebook",
] as const;

export function initialDiscoverPagination(enabled = true) {
  return Object.fromEntries(
    ["all", ...DISCOVER_PAGE_PLATFORMS].map((platform) => [
      platform,
      {
        cursor: null as string | null,
        hasMore: enabled,
      },
    ]),
  );
}

type PageInput = {
  automatic?: boolean;
  publisherPage?: (
    cursor: string | null,
    now: Date,
    signal: AbortSignal,
  ) => Promise<{ items: ContentSourceItem[]; nextCursor: string | null }>;
  userId: string;
  directionKey: string;
  platform: string;
  cursor?: string;
  nicheKeywords: string[];
  creatorNames: string[];
  language: string;
  region: string;
  preferredPlatforms?: string[];
  matches?: (item: ContentSourceItem) => boolean;
  cachedItems?: ContentSourceItem[];
};
export type DiscoverPageDependencies = {
  read: typeof readDiscoverPage;
  readCursor: typeof readDiscoverPageCursor;
  save: typeof saveDiscoverPage;
  fetch: typeof fetchDiscoverSourcePage;
  enrich: typeof enrichContentSources;
  assertCurrent: () => Promise<void>;
  now: () => Date;
};

/** Owner-bound, immutable page results make a retried request free of provider duplication. */
export async function loadDiscoverSourcePage(
  input: PageInput,
  overrides: Partial<DiscoverPageDependencies> = {},
) {
  const deps: DiscoverPageDependencies = {
    read: readDiscoverPage,
    readCursor: readDiscoverPageCursor,
    save: saveDiscoverPage,
    fetch: fetchDiscoverSourcePage,
    enrich: enrichContentSources,
    assertCurrent: async () => {},
    now: () => new Date(),
    ...overrides,
  };
  if (input.platform !== "all" && !DISCOVER_PAGE_PLATFORMS.some((p) => p === input.platform))
    throw new Error("Choose a supported Discover platform.");
  const now = deps.now();
  const scope = {
    userId: input.userId,
    directionKey: input.directionKey,
    platform: input.platform,
  };
  const requestKey = serverSha256(
    (input.automatic ? "scroll:" : "") +
      (input.cursor || `first:v8:${now.toISOString().slice(0, 10)}`),
  ).toString("hex");
  const cached = await deps.read({ ...scope, requestKey });
  if (cached) {
    // Cache provider results and continuations immutably, but do not freeze a
    // temporary metadata failure for the entire six-hour page lifetime.
    const unknown = cached.items.filter((item) =>
      ["publication_unknown", "followers_unknown", "traction_unknown"].includes(
        evaluateDiscoverQuality(item, now.getTime()).reason,
      ),
    );
    if (!unknown.length) return cached;
    try {
      const enriched = await deps.enrich(unknown, { timeoutMs: 8_000 });
      const refreshed = new Map(enriched.map((item) => [item.canonicalUrl, item]));
      const retryUrls = new Set(unknown.map((item) => item.canonicalUrl));
      return {
        ...cached,
        items: cached.items.map((item) =>
          retryUrls.has(item.canonicalUrl) ? refreshed.get(item.canonicalUrl) || item : item,
        ),
      };
    } catch {
      return cached;
    }
  }
  const prior = input.cursor ? await deps.readCursor({ ...scope, cursor: input.cursor }) : null;
  if (input.cursor && !prior)
    throw new Error("Discover continuation expired. Refresh to continue.");
  if (prior && !prior.hasMore) return prior;
  const preferred = (input.preferredPlatforms || []).filter((platform) =>
    DISCOVER_PAGE_PLATFORMS.some((supported) => supported === platform),
  );
  const platforms =
    input.platform === "all"
      ? [...new Set([...preferred, ...DISCOVER_PAGE_PLATFORMS])]
      : [input.platform];
  const state: DiscoverPageSourceState = prior
    ? { platforms: { ...prior.state.platforms }, offset: prior.state.offset }
    : { platforms: Object.fromEntries(platforms.map((platform) => [platform, null])), offset: 0 };
  const signal = AbortSignal.timeout(42_000);
  const items: ContentSourceItem[] = [];
  const warnings: string[] = [];
  const failed = new Set<string>();
  let advanced = 0;
  const selectedSocial = input.platform !== "all" && input.platform !== "YouTube";
  const checked = new Set<string>();
  const qualifies = (item: ContentSourceItem) =>
    evaluateDiscoverQuality(item, now.getTime()).eligible &&
    (!input.matches || input.matches(item));
  // Publisher continuations are owner scoped like provider cursors. They use
  // verified public feeds directly, so do not re-enrich or spend search credits.
  if (input.publisherPage && state.platforms.publishers !== false) {
    const page = await input.publisherPage(state.platforms.publishers || null, now, signal);
    state.platforms.publishers = page.nextCursor || false;
    const usable = dedupeSourceItems(page.items).filter(qualifies);
    if (usable.length || page.nextCursor) {
      await deps.assertCurrent();
      return deps.save({
        ...scope,
        requestKey,
        items: usable.slice(0, 150),
        state,
        hasMore: true,
        warnings: [],
      });
    }
  }
  // Check selected social pages before deciding whether another provider read is needed.
  // Empty qualifying pages still advance; neither old posts nor duplicates fill the gap.
  for (let attempt = 0; attempt < 3 && !signal.aborted; attempt++) {
    let selected: string | undefined;
    for (let scan = 0; scan < platforms.length; scan++) {
      const candidate = platforms[state.offset++ % platforms.length];
      if (state.platforms[candidate] !== false && !failed.has(candidate)) {
        selected = candidate;
        break;
      }
    }
    if (!selected) break;
    try {
      const page = await deps.fetch({
        ...(input.automatic ? { automatic: true } : {}),
        nicheKeywords: input.nicheKeywords,
        creatorNames: input.creatorNames,
        language: input.language,
        region: input.region,
        platform: selected,
        cursor: state.platforms[selected] || null,
        signal,
      });
      // A malformed response must not reset a previously valid provider token.
      // Other platforms can still make progress and cache their successful pages.
      if (page.hasMore && !page.nextCursor) throw new Error("Source continuation was interrupted.");
      if (selectedSocial) {
        const batch = dedupeSourceItems(page.items)
          .filter((item) => !checked.has(discoverPostKey(item)))
          .slice(0, 150 - checked.size);
        if (batch.length) {
          const verified = await deps.enrich(batch, { signal, timeoutMs: 8_000 });
          for (const item of batch) checked.add(discoverPostKey(item));
          items.push(...verified);
        }
      } else items.push(...page.items);
      warnings.push(...page.warnings);
      state.platforms[selected] = page.hasMore ? page.nextCursor : false;
      advanced++;
      if (
        dedupeSourceItems(items).filter(qualifies).length >= DISCOVER_PAGE_SIZE ||
        checked.size >= 150
      )
        break;
    } catch (error) {
      failed.add(selected);
      warnings.push(`${selected}: ${error instanceof Error ? error.message : "Source timed out."}`);
    }
  }
  const enriched = selectedSocial
    ? items
    : items.length
      ? await deps.enrich(dedupeSourceItems(items).slice(0, 150))
      : [];
  const observedKeys = new Set([
    ...checked,
    ...items.map(discoverPostKey),
    ...enriched.map(discoverPostKey),
  ]);
  // The latest brief already contains public posts for this exact direction. Keep
  // verified matches visible when the first provider page is empty or unavailable.
  const cachedMatches =
    !prior && input.platform !== "all"
      ? (input.cachedItems || []).filter(
          (item) =>
            item.platform === input.platform &&
            !observedKeys.has(discoverPostKey(item)) &&
            qualifies(item) &&
            Date.parse(item.retrievedAt) >= now.getTime() - 86_400_000,
        )
      : [];
  if (!advanced && failed.size && !cachedMatches.length)
    throw new Error(
      `More posts are temporarily unavailable. ${warnings.join(" ")} Please try again.`,
    );
  await deps.assertCurrent();
  return deps.save({
    ...scope,
    requestKey,
    items: cachedMatches.length
      ? dedupeSourceItems([...enriched.filter(qualifies), ...cachedMatches, ...enriched]).slice(
          0,
          150,
        )
      : dedupeSourceItems(enriched).slice(0, 150),
    state,
    hasMore: Object.values(state.platforms).some((cursor) => cursor !== false),
    warnings: [...new Set(warnings)].slice(0, 32).map((warning) => warning.slice(0, 2000)),
  });
}

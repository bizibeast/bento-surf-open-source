import { expect, it, vi } from "vitest";
import { loadDiscoverSourcePage } from "./content-discover-pagination.server";
import { fetchTrackedCreatorPosts } from "./content-discover-follows.server";
import { evaluateDiscoverQuality } from "./content-discover-quality";
import type { ContentSourceItem } from "./content-sources.server";

it("does not replace a newly observed low counter with a cached qualifying counter", async () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const cached: ContentSourceItem = {
    canonicalUrl: "https://www.instagram.com/p/reviewExample",
    title: "Software engineering",
    summary: "Software engineering",
    sourceName: "Instagram",
    platform: "Instagram",
    kind: "social_search",
    publishedAt: "2026-12-18T12:00:00Z",
    retrievedAt: "2026-12-19T09:00:00Z",
    stats: { followers: 2000, likes: 300 },
  };
  const observed = {
    ...cached,
    retrievedAt: now.toISOString(),
    stats: { followers: 2000, likes: 0 },
  };
  const page = await loadDiscoverSourcePage(
    {
      userId: "a1000000-0000-4000-8000-000000000001",
      directionKey: "software",
      platform: "Instagram",
      nicheKeywords: ["software"],
      creatorNames: [],
      language: "en",
      region: "us",
      cachedItems: [cached],
    },
    {
      now: () => now,
      read: async () => null,
      readCursor: async () => null,
      fetch: async () => ({ items: [observed], nextCursor: null, hasMore: false, warnings: [] }),
      enrich: async (items) => items,
      assertCurrent: async () => {},
      save: async (input) => ({
        id: "a1000000-0000-4000-8000-000000000002",
        ...input,
        expiresAt: "2026-12-19T18:00:00Z",
      }),
    },
  );
  expect(page.items[0].stats?.likes).toBe(0);
});

it.each(["meta", "public", "index"])(
  "tries search if %s candidates have no displayable evidence",
  async (source) => {
    const now = new Date("2026-12-19T12:00:00Z");
    const creator = {
      id: "creator",
      name: "Example",
      platform: "X",
      profileUrl: "https://www.x.com/example",
      topics: "",
      avatarUrl: null,
    };
    const raw: ContentSourceItem = {
      canonicalUrl: "https://x.com/example/status/2000000000000000000",
      title: "Public post",
      summary: "",
      sourceName: "X",
      platform: "X",
      kind: "social_search",
      publishedAt: "2026-12-18T12:00:00Z",
      retrievedAt: now.toISOString(),
      stats: {},
    };
    const qualified = {
      ...raw,
      canonicalUrl: "https://x.com/example/status/2000000000000000001",
      stats: { followers: 2000, likes: 300 },
    };
    const search = vi.fn(async () => [qualified]);
    vi.stubEnv("BRIGHT_DATA_API_KEY", "mock-only");
    try {
      const posts = await fetchTrackedCreatorPosts(
        creator,
        { language: "en", region: "us" },
        {
          search,
          reddit: async () => [],
          enrich: async (items) => items,
          metaPosts: async () => (source === "meta" ? [raw] : []),
          publicPosts: async () => (source === "public" ? [raw] : []),
          freeSearch: async () => (source === "index" ? [raw] : []),
        },
        { now },
      );
      expect(posts.some((post) => evaluateDiscoverQuality(post, now.getTime()).eligible)).toBe(
        true,
      );
      expect(search).toHaveBeenCalledOnce();
      expect(posts).toEqual(expect.arrayContaining([raw, qualified]));
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

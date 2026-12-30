import { describe, expect, it, vi } from "vitest";
import type { ContentSourceItem } from "./content-sources.server";
import {
  discoverSearchQuery,
  fetchTrendSources,
  getOrBuildTrendBrief,
  normalizeNicheKey,
  sourceMatchesDiscoverNiche,
} from "./content-briefs.server";

const input = {
  nicheKeywords: ["AI agents", "creator economy"],
  language: "en",
  region: "global",
  date: "2026-09-18",
};

const story = {
  canonicalUrl: "https://example.com/story",
  title: "AI agents for creators launch",
  summary: "Summary",
  sourceName: "Example",
  publishedAt: "2026-09-18T08:00:00.000Z",
  retrievedAt: "2026-09-18T09:00:00.000Z",
  kind: "rss" as const,
};

describe("shared niche briefs", () => {
  it("does not skip supported social platforms when free sources already provide enough stories", async () => {
    const search = vi.fn();
    const reserveSearch = vi.fn();
    const free = Array.from({ length: 12 }, (_, index) => ({
      ...story,
      canonicalUrl: `https://example.com/story-${index}`,
      title: `AI agents new development ${index}`,
      publishedAt: new Date().toISOString(),
    }));
    await fetchTrendSources(input, {
      search,
      reserveSearch,
      news: vi.fn().mockResolvedValue(free),
      youtube: vi.fn().mockResolvedValue([]),
      reddit: vi.fn().mockResolvedValue([]),
      hackerNews: vi.fn().mockResolvedValue([]),
    });
    expect(search).toHaveBeenCalledTimes(4);
    expect(reserveSearch).not.toHaveBeenCalled();
  });
  it("treats a platform as recovered when another adapter delivers relevant posts", async () => {
    const brief = await getOrBuildTrendBrief(input, {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn().mockResolvedValue([
        { status: "fulfilled", value: [{ ...story, platform: "Reddit" }] },
        { status: "rejected", reason: new Error("Reddit: upstream unavailable (502).") },
      ]),
      saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
    });
    expect(brief.items).toHaveLength(1);
    expect(brief.warnings).toEqual([]);
  });
  it("anchors broad interests to the niche and excludes unrelated strategy posts", () => {
    const topics = ["startup journey", "writing style", "hustle", "strategy"];
    expect(
      sourceMatchesDiscoverNiche(
        {
          ...story,
          title: "Boeing B737 Pilot View | Startup and Take Off",
          summary: "Cockpit startup and flight to Paris.",
        },
        topics,
      ),
    ).toBe(false);
    expect(discoverSearchQuery(topics)).toContain('("startup journey" "strategy")');
    expect(
      sourceMatchesDiscoverNiche(
        { ...story, title: "Seadra strategy", summary: "Pokémon team strategy" },
        topics,
      ),
    ).toBe(false);
    expect(
      sourceMatchesDiscoverNiche(
        {
          ...story,
          title: "Lessons from a bootstrapped founder",
          summary: "How we found our first customers",
        },
        topics,
      ),
    ).toBe(true);
  });
  it("researches topics as alternatives instead of requiring every unrelated keyword", () => {
    expect(discoverSearchQuery(["AI agents", "startup journey"])).toBe(
      '"AI agents" OR ("startup journey" OR "founder story" OR "bootstrapped founder")',
    );
  });

  it("manual refresh bypasses partial cached briefs and records precise source failures", async () => {
    const deps = {
      readBrief: vi
        .fn()
        .mockResolvedValue({ id: "old", items: [story], warnings: ["Reddit blocked"] }),
      fetchSources: vi.fn().mockResolvedValue([{ status: "fulfilled", value: [story] }]),
      saveBrief: vi.fn(async (brief) => ({ id: "new", ...brief })),
    };
    expect((await getOrBuildTrendBrief({ ...input, forceRefresh: true }, deps)).warnings).toEqual(
      [],
    );
    expect(deps.fetchSources).toHaveBeenCalledOnce();
    deps.fetchSources.mockResolvedValueOnce([
      { status: "rejected", reason: new Error("Social search: timeout") },
    ]);
    expect((await getOrBuildTrendBrief({ ...input, forceRefresh: true }, deps)).warnings).toEqual([
      "Social search: timeout",
    ]);
    expect(deps.saveBrief).toHaveBeenCalledTimes(2);
  });
  it("normalizes equivalent niche keyword sets to one key", () => {
    expect(normalizeNicheKey([" Creator Economy ", "AI Agents"])).toBe(
      normalizeNicheKey(["ai agents", "creator economy"]),
    );
    expect(normalizeNicheKey(["creator AI"])).toMatch(/^social-v19:/);
  });

  it("reuses one fresh brief for the same niche, language, region, and day", async () => {
    const existing = {
      id: "brief",
      ...input,
      nicheKey: normalizeNicheKey(input.nicheKeywords),
      items: [story],
      warnings: [],
    };
    const deps = {
      readBrief: vi.fn().mockResolvedValue(existing),
      fetchSources: vi.fn(),
      saveBrief: vi.fn(),
    };
    await expect(getOrBuildTrendBrief(input, deps)).resolves.toEqual(existing);
    expect(deps.fetchSources).not.toHaveBeenCalled();
  });

  it("keeps successful sources when one official source fails", async () => {
    const deps = {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn().mockResolvedValue([
        { status: "fulfilled" as const, value: [story] },
        { status: "rejected" as const, reason: new Error("RSS down") },
      ]),
      saveBrief: vi.fn(async (brief) => ({ id: "new", ...brief })),
    };
    const brief = await getOrBuildTrendBrief(input, deps);
    expect(brief.items).toEqual([story]);
    expect(brief.warnings).toContain("RSS down");
    expect(deps.saveBrief).toHaveBeenCalledTimes(1);
  });

  it("retains a larger balanced pool without letting one platform monopolize it", async () => {
    const platforms = [
      "YouTube",
      "Instagram",
      "TikTok",
      "LinkedIn",
      "X",
      "Threads",
      "Facebook",
      "Reddit",
      "Hacker News",
    ];
    const stories = Array.from({ length: 300 }, (_, index) => ({
      ...story,
      canonicalUrl: `https://example.com/${index}`,
      title: `AI agents for creators ${index}`,
      platform: platforms[index % platforms.length],
    }));
    const deps = {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn().mockResolvedValue([{ status: "fulfilled" as const, value: stories }]),
      saveBrief: vi.fn(async (brief) => ({ id: "new", ...brief })),
    };
    const items = (await getOrBuildTrendBrief(input, deps)).items;
    expect(items).toHaveLength(96);
    expect(items.filter((item) => item.platform === "Hacker News")).toHaveLength(4);
    for (const platform of platforms.slice(0, -1))
      expect(items.filter((item) => item.platform === platform).length).toBeGreaterThanOrEqual(10);
  });

  it("caches enriched media with the source and keeps posts when enrichment is unavailable", async () => {
    const enriched = {
      ...story,
      thumbnailUrl: "https://example.com/cover.jpg",
      authorAvatarUrl: "https://example.com/author.jpg",
    };
    const deps = {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn().mockResolvedValue([{ status: "fulfilled", value: [story] }]),
      enrichSources: vi.fn().mockResolvedValue([enriched]),
      saveBrief: vi.fn(async (brief) => ({ id: "new", ...brief })),
    };
    expect((await getOrBuildTrendBrief(input, deps)).items[0]).toEqual(enriched);
    deps.enrichSources.mockRejectedValueOnce(new Error("Source unavailable"));
    expect((await getOrBuildTrendBrief(input, deps)).items[0]).toEqual(story);
  });
});

it("expands narrow founder phrases and isolates briefs for different reference creators", () => {
  expect(discoverSearchQuery(["startup journey"])).toContain('"bootstrapped founder"');
  expect(discoverSearchQuery(["startup journey"])).toContain('"founder story"');
  expect(normalizeNicheKey(["startup journey"], ["Alex Hormozi"])).not.toBe(
    normalizeNicheKey(["startup journey"], ["Justin Welsh"]),
  );
});

it("matches each chosen interest independently without forcing startup context onto writing", () => {
  expect(
    sourceMatchesDiscoverNiche(
      {
        ...story,
        title: "Improve your copywriting",
        summary: "Clear hooks and storytelling for your readers.",
      },
      ["startup journey", "writing style"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      { ...story, title: "Boeing startup checklist", summary: "Engine startup before takeoff" },
      ["startup journey", "writing style"],
    ),
  ).toBe(false);
});

it("matches genre synonyms and keeps compound subjects specific", () => {
  expect(
    sourceMatchesDiscoverNiche(
      { ...story, title: "Observational stand-up", summary: "An everyday-life sketch" },
      ["comedy"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      { ...story, title: "A chef's favorite recipes", summary: "A new dish" },
      ["cooking"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      { ...story, title: "Coral reef restoration", summary: "Marine biology fieldwork" },
      ["coral reef restoration"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      { ...story, title: "Vintage car restoration", summary: "A new engine" },
      ["coral reef restoration"],
    ),
  ).toBe(false);
});

it("covers every social platform in four bounded searches without widening retries", async () => {
  const search = vi.fn(async (query, options) => {
    expect(await options.reserve()).toBe(true);
    return query.windowDays === 7 ? [] : [{ ...story, platform: "Instagram" }];
  });
  const reserveSearch = vi.fn().mockResolvedValue(true);
  const hackerNews = vi.fn().mockResolvedValue([]);
  const results = await fetchTrendSources(
    { ...input, nicheKeywords: ["comedy"], creatorNames: ["Trevor Noah"] },
    {
      search,
      reserveSearch,
      news: vi.fn().mockResolvedValue([]),
      youtube: vi.fn().mockResolvedValue([]),
      reddit: vi.fn().mockResolvedValue([]),
      hackerNews,
    },
  );
  expect(search).toHaveBeenCalledTimes(4);
  expect(reserveSearch).toHaveBeenCalledTimes(4);
  expect(search.mock.calls.filter(([query]) => query.windowDays === 7)).toHaveLength(0);
  expect(search.mock.calls.filter(([query]) => query.windowDays === 30)).toHaveLength(4);
  expect(new Set(search.mock.calls.slice(0, 2).map(([query]) => query.group)).size).toBe(2);
  expect(search.mock.calls[0][0]).toMatchObject({ limit: 40, query: '"comedy" OR "Trevor Noah"' });
  expect(hackerNews).not.toHaveBeenCalled();
  expect(results).toHaveLength(6);
});

it("counts transient retries against the same per-brief provider allowance", async () => {
  const accepted: boolean[] = [];
  const search = vi.fn(async (_query, options) => {
    accepted.push(await options.reserve());
    accepted.push(await options.reserve());
    return [];
  });
  const reserveSearch = vi.fn().mockResolvedValue(true);
  await fetchTrendSources(input, {
    search,
    reserveSearch,
    news: vi.fn().mockResolvedValue([]),
    youtube: vi.fn().mockResolvedValue([]),
    reddit: vi.fn().mockResolvedValue([]),
    hackerNews: vi.fn().mockResolvedValue([]),
  });
  expect(reserveSearch).toHaveBeenCalledTimes(4);
  expect(accepted.filter(Boolean)).toHaveLength(4);
  expect(search).toHaveBeenCalledTimes(4);
});

it("rejects old posts before and after metadata enrichment and keeps undated posts honest", async () => {
  const old = {
    ...story,
    canonicalUrl: "https://example.com/old",
    title: "AI agents old viral hit",
    publishedAt: "2023-09-18T08:00:00Z",
    stats: { views: 10_000_000 },
  };
  const unknown = {
    ...story,
    canonicalUrl: "https://example.com/unknown",
    title: "AI agents date unknown",
    publishedAt: null,
  };
  const hiddenOld = {
    ...unknown,
    canonicalUrl: "https://example.com/enriched-old",
    title: "AI agents date revealed",
  };
  const enrichSources = vi.fn(async (items: ContentSourceItem[]) =>
    items.map((item) =>
      item.canonicalUrl === hiddenOld.canonicalUrl
        ? { ...item, publishedAt: old.publishedAt }
        : item,
    ),
  );
  const brief = await getOrBuildTrendBrief(input, {
    readBrief: vi.fn().mockResolvedValue(null),
    fetchSources: vi
      .fn()
      .mockResolvedValue([{ status: "fulfilled", value: [old, unknown, hiddenOld, story] }]),
    enrichSources,
    saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
  });
  expect(enrichSources.mock.calls[0][0]).not.toContainEqual(old);
  expect(brief.items.map((item) => item.canonicalUrl)).toEqual([
    story.canonicalUrl,
    unknown.canonicalUrl,
  ]);
  expect(brief.items[1].publishedAt).toBeNull();
});

it("ranks a fresh breakout before a much bigger month-old lifetime total", async () => {
  const fresh = {
    ...story,
    canonicalUrl: "https://example.com/fresh",
    title: "AI agents breakout",
    platform: "YouTube",
    stats: { views: 10_000 },
  };
  const older = {
    ...story,
    canonicalUrl: "https://example.com/older",
    title: "AI agents established",
    platform: "YouTube",
    publishedAt: "2026-08-25T08:00:00Z",
    stats: { views: 50_000_000 },
  };
  const brief = await getOrBuildTrendBrief(input, {
    readBrief: vi.fn().mockResolvedValue(null),
    fetchSources: vi.fn().mockResolvedValue([{ status: "fulfilled", value: [older, fresh] }]),
    saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
  });
  expect(brief.items.map((item) => item.canonicalUrl)).toEqual([
    fresh.canonicalUrl,
    older.canonicalUrl,
  ]);
});

it("does not let an archived duplicate headline suppress the recent post", async () => {
  const recent = { ...story, canonicalUrl: "https://example.com/new" };
  const older = {
    ...story,
    canonicalUrl: "https://example.com/old",
    publishedAt: "2023-09-18T08:00:00Z",
  };
  const brief = await getOrBuildTrendBrief(input, {
    readBrief: vi.fn().mockResolvedValue(null),
    fetchSources: vi.fn().mockResolvedValue([{ status: "fulfilled", value: [older, recent] }]),
    saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
  });
  expect(brief.items.map((item) => item.canonicalUrl)).toEqual([recent.canonicalUrl]);
});

it("recognizes compound hashtags and typographic variants without broadening the subject", () => {
  expect(
    sourceMatchesDiscoverNiche({ ...story, title: "A new clip #standupcomedy", summary: "" }, [
      "stand-up comedy",
    ]),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche({ ...story, title: "𝗖𝗼𝗺𝗲𝗱𝘆 stories", summary: "" }, ["comedy"]),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      { ...story, title: "Marine fieldwork #coralreefrestoration", summary: "" },
      ["coral reef restoration"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche({ ...story, title: "A new vintage #carrestoration", summary: "" }, [
      "coral reef restoration",
    ]),
  ).toBe(false);
});

it("bounds long brief keys without collapsing differences beyond their readable prefix", () => {
  const sharedTopics = Array.from({ length: 12 }, (_, index) => `topic ${index} ${"a".repeat(45)}`);
  const creators = Array.from({ length: 8 }, (_, index) => `creator ${index} ${"b".repeat(30)}`);
  const first = normalizeNicheKey([...sharedTopics, "z final topic one"], creators);
  const second = normalizeNicheKey([...sharedTopics, "z final topic two"], creators);
  const third = normalizeNicheKey(
    [...sharedTopics, "z final topic one"],
    [...creators, "z final creator"],
  );
  expect(first.length).toBeLessThanOrEqual(500);
  expect(second.length).toBeLessThanOrEqual(500);
  expect(third.length).toBeLessThanOrEqual(500);
  expect(new Set([first, second, third]).size).toBe(3);
  expect(
    normalizeNicheKey([...sharedTopics, "z final topic one"].reverse(), creators.slice().reverse()),
  ).toBe(first);
  expect(normalizeNicheKey(["🎭".repeat(600)])).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
});

it("starts every social platform group even when free providers are slow or plentiful", async () => {
  let finishYouTube!: (items: ContentSourceItem[]) => void;
  const search = vi.fn(async (_query, options) => {
    await options.reserve();
    return [];
  });
  const work = fetchTrendSources(input, {
    search,
    reserveSearch: vi.fn().mockResolvedValue(true),
    news: vi.fn().mockResolvedValue(
      Array.from({ length: 12 }, (_, i) => ({
        ...story,
        canonicalUrl: `https://example.com/${i}`,
        publishedAt: new Date().toISOString(),
      })),
    ),
    youtube: vi.fn(
      () =>
        new Promise<ContentSourceItem[]>((resolve) => {
          finishYouTube = resolve;
        }),
    ),
    reddit: vi.fn().mockResolvedValue([]),
    hackerNews: vi.fn().mockResolvedValue([]),
  });
  await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(4));
  const groups = search.mock.calls.map(([query]) => query.group).join(" ");
  for (const host of [
    "instagram.com",
    "tiktok.com",
    "linkedin.com",
    "x.com",
    "threads.com",
    "facebook.com",
  ])
    expect(groups).toContain(host);
  finishYouTube([]);
  await work;
});

it("persists verified sources progressively before slow providers finish", async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const qualified = { ...story, platform: "YouTube", stats: { followers: 2000, views: 20000 } };
  const progress = vi.fn();
  const work = getOrBuildTrendBrief(
    input,
    {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn(async (_input, onBatch) => {
        onBatch?.([qualified]);
        await pending;
        return [{ status: "fulfilled" as const, value: [qualified] }];
      }),
      saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
    },
    progress,
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(progress).toHaveBeenCalledWith(
    expect.objectContaining({ id: "brief", items: [qualified] }),
  );
  release();
  expect((await work).items).toEqual([qualified]);
});

it("does not let progressive refreshes overwrite a complete brief shared with another workspace", async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const qualified = { ...story, platform: "YouTube", stats: { followers: 2000, views: 20000 } };
  const existing = {
    id: "shared",
    ...input,
    nicheKey: normalizeNicheKey(input.nicheKeywords),
    items: [qualified],
    warnings: [],
  };
  const saveBrief = vi.fn(async (value) => ({ id: "shared", ...value }));
  const progress = vi.fn();
  const work = getOrBuildTrendBrief(
    { ...input, forceRefresh: true },
    {
      readBrief: vi.fn().mockResolvedValue(existing),
      fetchSources: vi.fn(async (_input, onBatch) => {
        onBatch?.([qualified]);
        await pending;
        return [{ status: "fulfilled" as const, value: [qualified] }];
      }),
      saveBrief,
    },
    progress,
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(progress).toHaveBeenCalledWith(
    expect.objectContaining({ id: "shared", items: [qualified] }),
  );
  expect(saveBrief).not.toHaveBeenCalled();
  release();
  await work;
  expect(saveBrief).toHaveBeenCalledTimes(1);
  expect(saveBrief.mock.calls[0][0].warnings).toEqual([]);
});

it("rejects fictional CEO twist stories as startup evidence even when the synopsis contains founder and funding words", () => {
  expect(
    sourceMatchesDiscoverNiche(
      {
        title:
          "A Rich CEO Humiliated a Courier… Then Learned Who Really Owned the Company! #shorts",
        summary:
          "A ruthless tech founder arrives at Nexus Capital expecting a $20 million investment. But when he humiliates a soaked elderly courier...",
      },
      ["startup journey", "AI", "writing style"],
    ),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche(
      {
        title: "An Arrogant Billionaire Boss Mocked a Janitor Until He Discovered Her Secret",
        summary:
          "A fictional founder learns an unforgettable lesson in this moral story about his company.",
      },
      ["startup journey"],
    ),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche(
      {
        title: "Startup founder explains the mistakes behind her first funding round",
        summary:
          "The founder shares customer interviews, product changes and fundraising decisions.",
      },
      ["startup journey"],
    ),
  ).toBe(true);
});

it("does not admit unrelated posts whose only business evidence is promotional hashtags", () => {
  expect(
    sourceMatchesDiscoverNiche(
      {
        title: "Hawa se chalne wali gaadi.. 🔥 #startup #entrepreneur",
        summary: "Hawa se chalne wali gaadi.. #startup #entrepreneur.",
      },
      ["startup journey"],
    ),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche(
      {
        title: "My founder journey: why our customers stopped using the product #startup",
        summary: "What we changed after interviewing five customers.",
      },
      ["startup journey"],
    ),
  ).toBe(true);
});

it("does not treat correction metadata as standalone subject evidence or change cache identity", () => {
  const keywords = ["startup journey", "factual-correction", "ownership", "profile"];
  expect(
    sourceMatchesDiscoverNiche(
      { title: "Profile ownership rights", summary: "How to claim ownership of a social profile." },
      keywords,
    ),
  ).toBe(false);
  expect(discoverSearchQuery(keywords)).not.toContain('"ownership"');
  expect(normalizeNicheKey(keywords)).toContain("ownership");
});

it("keeps educational AI demos that use fictional examples and genuine fiction niches", () => {
  expect(
    sourceMatchesDiscoverNiche(
      {
        title: "How to build an AI writing app",
        summary: "The demo generates a fictional story to show how the tool works.",
      },
      ["AI"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      {
        title: "A Rich CEO Humiliated a Courier… Then Learned Who Really Owned the Company!",
        summary: "A fictional moral story with dramatic storytelling.",
      },
      ["storytelling", "fiction"],
    ),
  ).toBe(true);
});

it("rechecks cached brief relevance for routines without fetching or deleting stored history", async () => {
  const good = {
    ...story,
    title: "Startup founder shares customer research lessons",
    summary: "How the business changed its product after interviewing customers.",
  };
  const fictional = {
    ...story,
    canonicalUrl: "https://example.com/fiction",
    title: "A Rich CEO Humiliated a Courier… Then Learned Who Really Owned the Company!",
    summary: "A ruthless tech founder arrives expecting a $20 million investment.",
  };
  const existing = {
    id: "cached",
    ...input,
    nicheKeywords: ["startup journey"],
    nicheKey: normalizeNicheKey(["startup journey"]),
    items: [fictional, good],
    warnings: [],
  };
  const deps = {
    readBrief: vi.fn().mockResolvedValue(existing),
    fetchSources: vi.fn(),
    saveBrief: vi.fn(),
  };
  expect(
    (await getOrBuildTrendBrief({ ...input, nicheKeywords: ["startup journey"] }, deps)).items,
  ).toEqual([good]);
  expect(existing.items).toHaveLength(2);
  expect(deps.fetchSources).not.toHaveBeenCalled();
  expect(deps.saveBrief).not.toHaveBeenCalled();
});

it("matches exact singular forms of ordinary plural topic words without broadening compound subjects", () => {
  expect(
    sourceMatchesDiscoverNiche(
      {
        title: "Creator platform launches a new publishing tool",
        summary: "A practical publishing workflow.",
      },
      ["creator tools"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      { title: "A creator builds an AI agent", summary: "An automation demo." },
      ["AI agents"],
    ),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche(
      { title: "A new gardening tool", summary: "A useful tool for garden maintenance." },
      ["creator tools"],
    ),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche(
      { title: "A creator's toolbox", summary: "The empty box used in a studio." },
      ["creator tools"],
    ),
  ).toBe(false);
});

it("uses all focused interests in free sources and dedicates paid searches to networks without native discovery", async () => {
  const search = vi.fn().mockResolvedValue([]);
  const news = vi.fn().mockResolvedValue([]);
  const current = {
    ...story,
    publishedAt: new Date(Date.now() - 60_000).toISOString(),
    stats: { followers: 5000, likes: 150, comments: 20 },
  };
  const youtube = vi.fn().mockResolvedValue([{ ...current, platform: "YouTube" }]);
  const reddit = vi.fn().mockResolvedValue([{ ...current, platform: "Reddit" }]);
  await fetchTrendSources(input, {
    search,
    news,
    youtube,
    reddit,
    youtubeConfigured: true,
    hackerNews: vi.fn().mockResolvedValue([]),
  });
  expect(reddit).not.toHaveBeenCalled();
  for (const fetcher of [news, youtube]) {
    expect(fetcher.mock.calls[0][0]).toContain("AI agents");
    expect(fetcher.mock.calls[0][0]).toContain("creator economy");
  }
  expect(search).toHaveBeenCalledTimes(4);
  const groups = search.mock.calls.map(([request]) => request.group).join(" ");
  expect(groups).not.toMatch(/youtube|reddit/);
  for (const host of [
    "instagram.com",
    "tiktok.com",
    "linkedin.com",
    "x.com",
    "threads.com",
    "facebook.com",
  ])
    expect(groups).toContain(host);
});

it("verifies and publishes a fast social batch before unrelated slow providers finish", async () => {
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const candidate = {
    ...story,
    platform: "Instagram",
    kind: "social_search" as const,
    publishedAt: null,
    stats: {},
  };
  const verified = {
    ...candidate,
    publishedAt: story.publishedAt,
    stats: { followers: 2000, likes: 250 },
  };
  const enrichSources = vi.fn(async (items: ContentSourceItem[]) =>
    items.map((item) => (item.canonicalUrl === candidate.canonicalUrl ? verified : item)),
  );
  const progress = vi.fn();
  const work = getOrBuildTrendBrief(
    input,
    {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn(async (_input, onBatch) => {
        onBatch?.([candidate]);
        await slow;
        return [{ status: "fulfilled" as const, value: [candidate] }];
      }),
      enrichSources,
      saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
    },
    progress,
  );
  try {
    for (let i = 0; i < 30; i++) await Promise.resolve();
    expect(enrichSources).toHaveBeenCalledOnce();
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ items: [verified] }));
  } finally {
    release();
  }
  const result = await work;
  expect(result.items).toEqual([verified]);
  expect(enrichSources).toHaveBeenCalledOnce();
});

it("bounds overlapping metadata work to two batches and sixty-four distinct candidates", async () => {
  const candidates = Array.from({ length: 120 }, (_, index) => ({
    ...story,
    canonicalUrl: `https://example.com/post-${index}`,
    title: `AI agents demo ${index}`,
    platform: ["Instagram", "X", "YouTube", "TikTok", "Threads", "Facebook", "LinkedIn", "Reddit"][
      index % 8
    ],
    kind: "social_search" as const,
    stats: {},
  }));
  let concurrent = 0,
    peak = 0;
  const enrichSources = vi.fn(async (items: ContentSourceItem[]) => {
    concurrent++;
    peak = Math.max(peak, concurrent);
    await Promise.resolve();
    concurrent--;
    return items.map((item) => ({ ...item, stats: { followers: 2000, likes: 250 } }));
  });
  await getOrBuildTrendBrief(
    input,
    {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn(async (_input, onBatch) => {
        for (let offset = 0; offset < candidates.length; offset += 30)
          onBatch?.(candidates.slice(offset, offset + 30));
        return [{ status: "fulfilled" as const, value: candidates }];
      }),
      enrichSources,
      saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
    },
    vi.fn(),
  );
  const visited = enrichSources.mock.calls.flatMap(([items]) =>
    items.map((item) => item.canonicalUrl),
  );
  expect(visited).toHaveLength(64);
  expect(new Set(visited).size).toBe(64);
  expect(peak).toBeLessThanOrEqual(2);
});

it("retains a YouTube search path within four paid attempts when its official API is unavailable", async () => {
  const search = vi.fn().mockResolvedValue([]);
  await fetchTrendSources(input, {
    search,
    youtubeConfigured: false,
    news: vi.fn().mockResolvedValue([]),
    youtube: vi.fn().mockResolvedValue([]),
    reddit: vi.fn().mockResolvedValue([]),
    hackerNews: vi.fn().mockResolvedValue([]),
  });
  expect(search).toHaveBeenCalledTimes(4);
  expect(search.mock.calls.map(([request]) => request.group).join(" ")).toContain("youtube.com");
});

it("reserves verification capacity for platforms arriving after a large fast batch", async () => {
  const early = Array.from({ length: 40 }, (_, index) => ({
    ...story,
    canonicalUrl: `https://example.com/fast-${index}`,
    platform: "Instagram",
    kind: "social_search" as const,
    stats: {},
  }));
  const late = {
    ...story,
    canonicalUrl: "https://example.com/late-x",
    platform: "X",
    kind: "social_search" as const,
    stats: {},
  };
  const enrichSources = vi.fn(async (items: ContentSourceItem[]) => items);
  await getOrBuildTrendBrief(
    input,
    {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn(async (_input, onBatch) => {
        onBatch?.(early);
        await Promise.resolve();
        onBatch?.([late]);
        return [{ status: "fulfilled" as const, value: [...early, late] }];
      }),
      enrichSources,
      saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
    },
    vi.fn(),
  );
  const visited = enrichSources.mock.calls.flatMap(([items]) => items);
  expect(visited.filter((item) => item.platform === "Instagram")).toHaveLength(8);
  expect(visited).toContainEqual(late);
});

it.each(["unchanged", "failed"])(
  "retains later native evidence in the final brief when early enrichment is %s",
  async (outcome) => {
    const sparse = {
      ...story,
      canonicalUrl: "https://www.youtube.com/watch?v=native-result",
      kind: "social_search" as const,
      sourceName: "Search",
      platform: "YouTube",
      publishedAt: null,
      stats: {},
    };
    const native = {
      ...sparse,
      kind: "youtube" as const,
      sourceName: "YouTube",
      publishedAt: story.publishedAt,
      stats: { followers: 5000, views: 25000 },
    };
    const enrichSources = vi.fn(async (items: ContentSourceItem[]) => {
      if (outcome === "failed") throw new Error("Unavailable");
      return items;
    });
    const progress = vi.fn();
    const result = await getOrBuildTrendBrief(
      input,
      {
        readBrief: vi.fn().mockResolvedValue(null),
        fetchSources: vi.fn(async (_input, onBatch) => {
          onBatch?.([sparse]);
          await Promise.resolve();
          onBatch?.([native]);
          return [
            { status: "fulfilled" as const, value: [native] },
            { status: "fulfilled" as const, value: [sparse] },
          ];
        }),
        enrichSources,
        saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
      },
      progress,
    );
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ items: [native] }));
    expect(result.items).toEqual([native]);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ items: [native] }));
  },
);

it("merges complementary public metadata while retaining explicit native zero observations", async () => {
  const sparse = {
    ...story,
    canonicalUrl: "https://www.youtube.com/watch?v=native-zero",
    kind: "social_search" as const,
    platform: "YouTube",
    publishedAt: null,
    stats: {},
  };
  const native = {
    ...sparse,
    kind: "youtube" as const,
    publishedAt: story.publishedAt,
    stats: { followers: 5000, views: 0, likes: null },
  };
  const enriched = {
    ...sparse,
    publishedAt: story.publishedAt,
    thumbnailUrl: "https://example.com/cover.jpg",
    stats: { followers: 5000, views: 25000, likes: 50 },
  };
  const progress = vi.fn();
  const result = await getOrBuildTrendBrief(
    input,
    {
      readBrief: vi.fn().mockResolvedValue(null),
      fetchSources: vi.fn(async (_input, onBatch) => {
        onBatch?.([sparse]);
        await Promise.resolve();
        onBatch?.([native]);
        return [{ status: "fulfilled" as const, value: [native, sparse] }];
      }),
      enrichSources: vi.fn().mockResolvedValue([enriched]),
      saveBrief: vi.fn(async (value) => ({ id: "brief", ...value })),
    },
    progress,
  );
  expect(
    progress.mock.calls
      .flatMap(([brief]) => brief.items)
      .some((item: ContentSourceItem) => item.stats?.views === 25000),
  ).toBe(false);
  expect(result.items[0]).toMatchObject({
    kind: "youtube",
    thumbnailUrl: enriched.thumbnailUrl,
    stats: { followers: 5000, views: 0, likes: 50 },
  });
});

it("keeps a storytelling method tag from admitting fictional CEO stories into a business or AI niche", () => {
  const fiction = {
    title: "Billionaire CEO humiliates a janitor until he learns who really owned the business",
    summary:
      "A fictional story about a founder, funding and a dramatic ownership reveal. Storytelling.",
  };
  expect(sourceMatchesDiscoverNiche(fiction, ["startup journey", "AI", "storytelling"])).toBe(
    false,
  );
  expect(sourceMatchesDiscoverNiche(fiction, ["fiction", "storytelling"])).toBe(true);
});

describe("contextual fundraising discovery", () => {
  const topics = ["startup journey", "fundraising", "AI", "strategy"];
  it.each([
    "Ilhan Omar Resurfaces With Fundraising Plea As Immigration Status Probe Intensifies",
    "Talarico’s Record-Breaking Fundraising",
    "Chained Together (+ Fundraising for my Friend)",
    "MIDTERM MONEY: Democrats lead Senate fundraising, GOP holds more PAC cash",
    "Our Daughter’s School Cancer Fundraising – Day 1",
    "From Corporate Retail to Youth Non-Profit CEO: Making Fundraising Fun",
  ])("excludes unrelated fundraising: %s", (title) => {
    expect(
      sourceMatchesDiscoverNiche({ title, summary: "Fundraising updates #AI #business" }, topics),
    ).toBe(false);
  });
  it("retains startup capital-raising and unrelated AI sources", () => {
    expect(
      sourceMatchesDiscoverNiche(
        {
          title: "Fundraising lessons from our seed round",
          summary: "How we found our first angel investors",
        },
        topics,
      ),
    ).toBe(true);
    expect(
      sourceMatchesDiscoverNiche(
        {
          title: "Top 5 AI Building Blocks Every Engineer Should Know",
          summary: "System design with AI",
        },
        topics,
      ),
    ).toBe(true);
  });
  it("keeps charity and political fundraising available for their own niches", () => {
    expect(
      sourceMatchesDiscoverNiche(
        { title: "School cancer fundraising", summary: "Charity donations" },
        ["charity", "fundraising"],
      ),
    ).toBe(true);
    expect(
      sourceMatchesDiscoverNiche(
        { title: "Senate election fundraising", summary: "Political campaign" },
        ["politics", "fundraising"],
      ),
    ).toBe(true);
  });
  it("qualifies ambiguous fundraising before searching", async () => {
    expect(discoverSearchQuery(topics)).toContain('"startup fundraising"');
    expect(discoverSearchQuery(topics)).not.toContain(' OR "fundraising"');
    const youtube = vi.fn(async () => []);
    await fetchTrendSources(
      { ...input, nicheKeywords: topics },
      {
        search: vi.fn(async () => []),
        reserveSearch: vi.fn(async () => true),
        youtube,
        news: vi.fn(async () => []),
        reddit: vi.fn(async () => []),
        hackerNews: vi.fn(async () => []),
      },
    );
    expect(youtube).toHaveBeenCalledWith(
      expect.stringContaining('"startup fundraising"'),
      expect.any(Object),
    );
  });
});

it("checks generic social search hits against their actual captions before admitting them", async () => {
  const generic = {
    ...story,
    title: "A post on TikTok",
    summary: "",
    platform: "TikTok",
    kind: "social_search" as const,
    publishedAt: null,
  };
  const other = { ...generic, canonicalUrl: "https://example.com/other" };
  const brief = await getOrBuildTrendBrief(
    input,
    {
      readBrief: async () => null,
      fetchSources: async (_, onBatch) => {
        onBatch?.([generic, other]);
        return [{ status: "fulfilled", value: [generic, other] }];
      },
      enrichSources: async (items) =>
        items.map((item) => ({
          ...item,
          summary:
            item.canonicalUrl === generic.canonicalUrl
              ? "Building AI agents"
              : "My surfing holiday",
          publishedAt: story.publishedAt,
          stats: { followers: 4000, likes: 200 },
        })),
      saveBrief: async (value) => ({ id: "brief", ...value }),
    },
    vi.fn(),
  );
  expect(brief.items.map((item) => item.canonicalUrl)).toEqual([generic.canonicalUrl]);
});

it("shows yesterday's verified matches while today's provider is pending and preserves their observation dates", async () => {
  const cached = {
    ...story,
    platform: "Instagram",
    kind: "social_search" as const,
    stats: { followers: 1000, likes: 300 },
    retrievedAt: "2026-09-17T23:59:59.999Z",
    publishedAt: "2026-09-17T12:00:00Z",
  };
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const progress = vi.fn();
  const work = getOrBuildTrendBrief(
    input,
    {
      readBrief: async () => ({
        ...input,
        date: "2026-09-17",
        nicheKey: normalizeNicheKey(input.nicheKeywords),
        id: "yesterday",
        items: [
          cached,
          {
            ...cached,
            canonicalUrl: "https://example.com/stale",
            retrievedAt: "2026-09-10T12:00:00Z",
          },
        ],
        warnings: [],
      }),
      fetchSources: async () => {
        await pending;
        return [{ status: "rejected", reason: new Error("Instagram: unavailable") }];
      },
      saveBrief: async (value) => ({ ...value, id: "today" }),
    },
    progress,
  );
  await vi.waitFor(() =>
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ id: "yesterday", items: [cached] }),
    ),
  );
  release();
  expect(await work).toMatchObject({
    id: "today",
    items: [cached],
    warnings: ["Instagram: unavailable"],
  });
});

it("requires the specific subject of compound startup and writing interests", () => {
  expect(
    sourceMatchesDiscoverNiche(
      { title: "A founder hired her first employee", summary: "How to build a company" },
      ["startup accounting"],
    ),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche({ title: "How I write novels", summary: "Writing my first book" }, [
      "technical writing",
    ]),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche({ title: "Technical writing for developers", summary: "" }, [
      "technical writing",
    ]),
  ).toBe(true);
});

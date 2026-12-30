import { afterEach, expect, it, vi } from "vitest";
import {
  freeFirstDiscoverPage,
  freeFirstCreatorProfiles,
  metaCreatorPosts,
  searchFacebookPages,
  publicTopicLinks,
} from "./content-discover-free-search.server";
import { socialSearchItems, socialSearchPlatforms } from "./content-social-search.server";
import { reserveProviderUsage } from "./provider-budget.server";
import type { ContentSourceItem } from "./content-sources.server";

const urls: Record<string, string> = {
  Instagram: "https://www.instagram.com/reel/abc",
  YouTube: "https://www.youtube.com/watch?v=abcdefghijk",
  TikTok: "https://www.tiktok.com/@example/video/123456789",
  LinkedIn: "https://www.linkedin.com/posts/example_update",
  X: "https://x.com/example/status/123",
  Threads: "https://www.threads.com/@example/post/abc",
  Facebook: "https://www.facebook.com/example/posts/123",
  Reddit: "https://www.reddit.com/r/software/comments/abc/post",
};
const search = (platform: string) => ({
  query: '"software"',
  group: socialSearchPlatforms.find((p) => p.platform === platform)!.group,
  language: "en",
  region: "us",
  windowDays: 30 as const,
});
const env = { BRIGHT_DATA_API_KEY: "paid-test", CONTENT_DISCOVER_TAVILY_API_KEY: "free-test" };
const qualify = (items: ContentSourceItem[]) =>
  Promise.resolve(
    items.map((item) => ({
      ...item,
      publishedAt: new Date(Date.now() - 60_000).toISOString(),
      stats: { followers: 5000, likes: 500, comments: 20 },
    })),
  );
afterEach(() => vi.clearAllMocks());

it.each(Object.keys(urls))(
  "uses free-tier search before any paid reservation for %s",
  async (platform) => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.tavily.com/search");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        search_depth: "basic",
        auto_parameters: false,
      });
      expect(vi.mocked(reserveProviderUsage)).toHaveBeenCalledWith("discover_search_credits");
      return Response.json({
        results: [{ title: "Software", url: urls[platform], content: "Software engineering" }],
      });
    });
    const reserve = vi.fn();
    const page = await freeFirstDiscoverPage(
      search(platform),
      { fetcher, env, reserve, enrich: qualify },
      Promise.resolve([]),
    );
    expect(page.items.map((item) => item.platform)).toEqual([platform]);
    expect(reserve).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);
it("uses only the sharing post's public links and verifies original evidence before spending", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json([
      {
        visibility: "public",
        card: { url: urls.X, title: "Software release" },
        created_at: new Date().toISOString(),
        favourites_count: 99999,
      },
      { visibility: "private", card: { url: urls.Instagram, title: "Private" } },
    ]),
  );
  const links = await publicTopicLinks("software", { fetcher });
  expect(links).toHaveLength(1);
  expect(links[0]).toMatchObject({ platform: "X", stats: {}, publishedAt: null });
  const page = await freeFirstDiscoverPage(
    search("X"),
    { fetcher, env, enrich: qualify },
    Promise.resolve(links),
  );
  expect(page.items[0].stats?.followers).toBe(5000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(reserveProviderUsage).not.toHaveBeenCalled();
});
it("searches only the uncovered platform with Bright Data when free credits are exhausted", async () => {
  vi.mocked(reserveProviderUsage).mockRejectedValueOnce(new Error("credit cap"));
  const reserve = vi.fn(async () => true);
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(input).toBe("https://api.brightdata.com/request");
    const query = new URL(JSON.parse(String(init?.body)).url).searchParams.get("q");
    expect(query).toContain("linkedin.com");
    expect(query).not.toContain("x.com");
    return Response.json({ organic: [{ link: urls.LinkedIn, title: "Software" }] });
  });
  const existing = socialSearchItems(
    { organic: [{ link: urls.X, title: "Software" }] },
    new Date().toISOString(),
  );
  const page = await freeFirstDiscoverPage(
    { ...search("X"), group: search("X").group + " OR " + search("LinkedIn").group },
    { env, fetcher, reserve, enrich: qualify },
    Promise.resolve(existing),
  );
  expect(page.items.map((item) => item.platform)).toEqual(["X", "LinkedIn"]);
  expect(reserve).toHaveBeenCalledOnce();
});
it("sends no search when both reservations are denied", async () => {
  vi.mocked(reserveProviderUsage).mockRejectedValueOnce(new Error("credit cap"));
  const fetcher = vi.fn();
  await expect(
    freeFirstDiscoverPage(
      search("X"),
      { env, fetcher, reserve: async () => false },
      Promise.resolve([]),
    ),
  ).rejects.toThrow(/budget/);
  expect(fetcher).not.toHaveBeenCalled();
});
it("resumes the paid cursor directly without repeating the free lookup", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(input).toBe("https://api.brightdata.com/request");
    expect(new URL(JSON.parse(String(init?.body)).url).searchParams.get("start")).toBe("10");
    return Response.json({ organic: [] });
  });
  await freeFirstDiscoverPage(
    { ...search("X"), start: 10 },
    { env, fetcher, reserve: async () => true },
  );
  expect(fetcher).toHaveBeenCalledOnce();
  expect(reserveProviderUsage).not.toHaveBeenCalledWith("discover_search_credits");
});
it("limits Instagram hashtag reads to configured topics and never assigns missing views", async () => {
  const metaEnv = {
    INSTAGRAM_ACCESS_TOKEN: "meta",
    INSTAGRAM_BUSINESS_ACCOUNT_ID: "123",
    META_DISCOVER_INSTAGRAM_HASHTAGS: "software",
  };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [{ id: "12" }] }))
    .mockResolvedValueOnce(
      Response.json({
        data: [
          {
            permalink: urls.Instagram,
            caption: "Software",
            like_count: 109,
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    );
  const onVerified = vi.fn();
  const page = await freeFirstDiscoverPage(
    search("Instagram"),
    { env: { ...metaEnv, BRIGHT_DATA_API_KEY: "paid-test" }, onVerified, fetcher },
    Promise.resolve([]),
  );
  expect(onVerified).toHaveBeenCalledWith(
    expect.arrayContaining([expect.objectContaining({ instagramTopHashtag: "software" })]),
  );
  expect(page.items[0].instagramTopHashtag).toBe("software");
  expect(page.items[0].stats).toMatchObject({ likes: 109 });
  expect(page.items[0].stats?.views).toBeUndefined();
  await freeFirstDiscoverPage(
    { ...search("Instagram"), query: "outdoors" },
    { env: metaEnv, fetcher },
    Promise.resolve([]),
  );
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("reads Threads from the official keyword endpoint using only its dedicated token", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe("https://graph.threads.com/v1.0/keyword_search");
    expect(url.searchParams.get("q")).toBe("software");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer threads");
    return Response.json({
      data: [{ permalink: urls.Threads, text: "Software", timestamp: new Date().toISOString() }],
    });
  });
  expect(
    (
      await freeFirstDiscoverPage(
        search("Threads"),
        { env: { THREADS_DISCOVER_ACCESS_TOKEN: "threads" }, fetcher },
        Promise.resolve([]),
      )
    ).items[0].platform,
  ).toBe("Threads");
  expect(
    fetcher.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("search_type")),
  ).toEqual(["TOP", "RECENT"]);
});
it("reads a matching Instagram professional account and rejects other identities", async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      business_discovery: {
        username: "sample",
        followers_count: 3200,
        media: {
          data: [
            {
              permalink: urls.Instagram,
              caption: "A reel",
              media_type: "VIDEO",
              comments_count: 4,
              view_count: 9600,
              like_count: 20,
            },
          ],
        },
      },
    }),
  );
  const options = {
    fetcher,
    env: { INSTAGRAM_ACCESS_TOKEN: "meta", INSTAGRAM_BUSINESS_ACCOUNT_ID: "123" },
  };
  expect(
    (await metaCreatorPosts("https://www.instagram.com/sample/", "Instagram", options))[0],
  ).toMatchObject({
    author: "sample",
    mediaType: "video",
    stats: { followers: 3200, views: 9600, likes: 20, engagementRate: 24 / 9600 },
  });
  expect(await metaCreatorPosts("https://www.instagram.com/other", "Instagram", options)).toEqual(
    [],
  );
});
it("accepts only the requested Facebook Page's own published posts", async () => {
  const post = {
    from: { id: "123" },
    message: "Software",
    permalink_url: urls.Facebook,
    post_likes: { summary: { total_count: 180 } },
    comments: { summary: { total_count: 0 } },
    is_published: true,
  };
  const fetcher = vi.fn(async () =>
    Response.json({
      id: "123",
      name: "Example",
      followers_count: 9999,
      posts: { data: [post, { ...post, is_published: false }, { ...post, from: { id: "456" } }] },
    }),
  );
  const posts = await metaCreatorPosts("https://www.facebook.com/example", "Facebook", {
    fetcher,
    env: { META_DISCOVER_PAGE_APP_TOKEN: "app" },
  });
  expect(posts).toHaveLength(1);
  expect(posts[0].stats).toMatchObject({ followers: 9999, likes: 180, comments: 0 });
});
it("resolves an exact public creator name before using search credits", async () => {
  const entity = {
    labels: { en: { value: "Example" } },
    claims: { P2003: [{ rank: "normal", mainsnak: { datavalue: { value: "example" } } }] },
  };
  const fetcher = vi.fn(async () => Response.json({ entities: { Q1: entity } }));
  const profiles = await freeFirstCreatorProfiles(
    { name: "Example", region: "us", language: "en" },
    { env, fetcher },
  );
  expect(profiles[0].profileUrl).toBe("https://www.instagram.com/example");
  expect(reserveProviderUsage).not.toHaveBeenCalled();
});

it("honors a Discover-only paid-search opt-out even when other features have a Bright Data key", async () => {
  const fetcher = vi.fn();
  const options = {
    env: { BRIGHT_DATA_API_KEY: "shared", CONTENT_DISCOVER_BRIGHT_DATA_FALLBACK: "off" },
    fetcher,
  };
  expect((await freeFirstDiscoverPage(search("X"), options, Promise.resolve([]))).items).toEqual(
    [],
  );
  await expect(freeFirstDiscoverPage({ ...search("X"), start: 10 }, options)).rejects.toThrow(
    /not configured/,
  );
  expect(fetcher).not.toHaveBeenCalled();
  expect(reserveProviderUsage).not.toHaveBeenCalled();
});

it("delivers relevant Meta Top Media before a slower shared search finishes", async () => {
  const onVerified = vi.fn();
  let unblock!: (items: ContentSourceItem[]) => void;
  const slower = new Promise<ContentSourceItem[]>((resolve) => {
    unblock = resolve;
  });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [{ id: "123" }] }))
    .mockResolvedValueOnce(
      Response.json({
        data: [
          { permalink: urls.Instagram, caption: "Software", timestamp: new Date().toISOString() },
        ],
      }),
    );
  const result = freeFirstDiscoverPage(
    search("Instagram"),
    {
      env: { INSTAGRAM_ACCESS_TOKEN: "operator", INSTAGRAM_BUSINESS_ACCOUNT_ID: "123" },
      fetcher,
      onVerified,
    },
    slower,
  );
  try {
    await vi.waitFor(() => expect(onVerified).toHaveBeenCalledOnce());
  } finally {
    unblock([]);
  }
  expect((await result).items[0].instagramTopHashtag).toBe("software");
  expect(onVerified).toHaveBeenCalledOnce();
});

it("publishes fresh hashtag results when Top Media is unavailable", async () => {
  const onVerified = vi.fn();
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("ig_hashtag_search")) return Response.json({ data: [{ id: "15" }] });
    if (url.pathname.endsWith("top_media")) return Response.json({ error: {} }, { status: 403 });
    expect(url.pathname.endsWith("/15/recent_media")).toBe(true);
    expect(url.searchParams.get("user_id")).toBe("123");
    return Response.json({
      data: [
        { permalink: urls.Instagram, caption: "Software", timestamp: new Date().toISOString() },
        {
          permalink: "https://www.instagram.com/reel/stale",
          caption: "Software",
          timestamp: new Date(Date.now() - 2 * 86400000).toISOString(),
        },
      ],
    });
  });
  await freeFirstDiscoverPage(
    search("Instagram"),
    {
      onVerified,
      fetcher,
      env: { INSTAGRAM_ACCESS_TOKEN: "meta", INSTAGRAM_BUSINESS_ACCOUNT_ID: "123" },
    },
    Promise.resolve([]),
  );
  expect(onVerified).toHaveBeenCalledOnce();
  const posts = onVerified.mock.calls[0][0];
  expect(posts).toHaveLength(1);
  expect(posts[0].instagramRecentHashtag).toBe("software");
  expect(posts[0].instagramTopHashtag).toBeUndefined();
});

it("keeps Threads TOP results when RECENT fails and preserves unknown engagement", async () => {
  const fetcher = vi.fn<typeof fetch>(async (input) =>
    new URL(String(input)).searchParams.get("search_type") === "TOP"
      ? Response.json({
          data: [
            { permalink: urls.Threads, text: "Software", timestamp: new Date().toISOString() },
          ],
        })
      : Response.json({ error: {} }, { status: 403 }),
  );
  const onVerified = vi.fn();
  const page = await freeFirstDiscoverPage(
    search("Threads"),
    { fetcher, onVerified, env: { THREADS_DISCOVER_ACCESS_TOKEN: "test" } },
    Promise.resolve([]),
  );
  expect(page.items[0]).toMatchObject({ threadsTopTopic: "software", stats: { likes: null } });
  expect(onVerified).toHaveBeenCalledOnce();
});
it("searches Pages by name and returns selectable stable Page IDs", async () => {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe("/v25.0/pages/search");
    expect(url.searchParams.get("q")).toBe("Creator Studio");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer operator");
    return Response.json({
      data: [
        { id: "987", name: "Studio" },
        { id: "987", name: "Studio" },
        { id: "bad", name: "Bad" },
      ],
    });
  });
  expect(
    await searchFacebookPages("Creator Studio", {
      fetcher,
      env: { META_DISCOVER_PAGE_APP_TOKEN: "operator" },
    }),
  ).toEqual([
    { id: "987", name: "Studio", profileUrl: "https://www.facebook.com/profile.php?id=987" },
  ]);
  await expect(searchFacebookPages("Example", { fetcher, env: {} })).rejects.toThrow("unavailable");
  expect(fetcher).toHaveBeenCalledOnce();
});

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLinkedInMemberPostAnalyticsUrl,
  buildLinkedInPostsUrl,
  fetchSocialContentInsights,
  fetchSocialContentInsightsPage,
  normalizeLinkedInPostAnalytics,
} from "./social-content-insights.server";

afterEach(() => vi.unstubAllGlobals());

describe("Social content insights", () => {
  it("keeps all carousel attachments with their actual media type instead of one thumbnail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        new URL(String(input)).pathname.endsWith("/media")
          ? new Response(
              JSON.stringify({
                data: [
                  {
                    id: "parent",
                    caption: "A real product launch.",
                    media_type: "CAROUSEL_ALBUM",
                    timestamp: "2026-10-01T00:00:00Z",
                    children: {
                      data: [
                        {
                          id: "photo",
                          media_type: "IMAGE",
                          media_url: "https://scontent.cdninstagram.com/photo.jpg",
                        },
                        {
                          id: "clip",
                          media_type: "VIDEO",
                          media_url: "https://scontent.cdninstagram.com/clip.mp4",
                        },
                      ],
                    },
                  },
                ],
              }),
            )
          : new Response(JSON.stringify({ error: { code: 10, message: "Metric unavailable" } }), {
              status: 403,
            }),
      ),
    );
    const result = await fetchSocialContentInsightsPage(
      { id: "connection", provider: "instagram", provider_user_id: "account", scopes: [] },
      "token",
      null,
    );
    expect(result.content[0].mediaSources).toEqual([
      { id: "photo", type: "image", url: "https://scontent.cdninstagram.com/photo.jpg" },
      { id: "clip", type: "video", url: "https://scontent.cdninstagram.com/clip.mp4" },
    ]);
  });
  it("builds the official member posts finder URL", () => {
    const url = buildLinkedInPostsUrl("urn:li:person:abc/123");

    expect(url.pathname).toBe("/rest/posts");
    expect(url.searchParams.get("author")).toBe("urn:li:person:abc/123");
    expect(url.searchParams.get("q")).toBe("author");
    expect(url.searchParams.get("sortBy")).toBe("LAST_MODIFIED");
    expect(url.searchParams.get("count")).toBe("6");
  });

  it("builds a per-post TOTAL analytics query", () => {
    const url = buildLinkedInMemberPostAnalyticsUrl("urn:li:share:123", "IMPRESSION");

    expect(url.pathname).toBe("/rest/memberCreatorPostAnalytics");
    expect(url.searchParams.get("q")).toBe("entity");
    expect(url.searchParams.get("entity")).toBe("(share:urn:li:share:123)");
    expect(url.searchParams.get("queryType")).toBe("IMPRESSION");
    expect(url.searchParams.get("aggregation")).toBe("TOTAL");
  });

  it("normalizes LinkedIn metric counts without inventing missing data", () => {
    expect(
      normalizeLinkedInPostAnalytics([
        { metricType: "IMPRESSION", count: 1200 },
        { metricType: "MEMBERS_REACHED", count: 900 },
        { metricType: "REACTION", count: 40 },
        { metricType: "COMMENT", count: 5 },
        { metricType: "RESHARE", count: 3 },
        { metricType: "POST_SAVE", count: 7 },
      ]),
    ).toEqual({
      impressions: 1200,
      reach: 900,
      likes: 40,
      comments: 5,
      shares: 3,
      saves: 7,
      engagements: 55,
    });
  });

  it("imports every available Graph page instead of stopping after the first 100 posts", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "first", created_time: "2026-01-01T00:00:00.000Z" }],
            paging: { cursors: { after: "page-2" } },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "second", created_time: "2025-12-01T00:00:00.000Z" }],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const items = await fetchSocialContentInsights(
      {
        id: "connection",
        provider: "facebook",
        provider_user_id: "page",
        provider_handle: "creator",
        scopes: ["read_insights"],
      },
      "token",
    );

    expect(items.map((item) => item.remotePostId)).toEqual(["first", "second"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries Instagram history through the token owner when the stored account id returns no media", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                id: "post-1",
                caption: "Older post",
                media_type: "IMAGE",
                permalink: "https://www.instagram.com/p/post-1/",
                timestamp: "2026-07-01T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ name: "views", total_value: { value: 1200 } }] }), {
          status: 200,
        }),
      )
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { code: 10, message: "Metric unavailable" } }), {
            status: 403,
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const items = await fetchSocialContentInsights(
      {
        id: "connection",
        provider: "instagram",
        provider_user_id: "stored-account-id",
        provider_handle: "creator",
      },
      "token",
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ remotePostId: "post-1", views: 1200 });
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/v25.0/me/media");
  });

  it("keeps Instagram media when detailed insights are unavailable", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                id: "post-1",
                caption: "Useful post",
                media_type: "IMAGE",
                permalink: "https://www.instagram.com/p/post-1/",
                timestamp: "2026-07-01T00:00:00.000Z",
                like_count: 45,
                comments_count: 7,
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 10, message: "Metric unavailable" } }), {
          status: 403,
        }),
      )
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { code: 10, message: "Metric unavailable" } }), {
            status: 403,
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const items = await fetchSocialContentInsights(
      {
        id: "connection",
        provider: "instagram",
        provider_user_id: "stored-account-id",
        provider_handle: "creator",
      },
      "token",
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      remotePostId: "post-1",
      likes: 45,
      comments: 7,
      engagements: 52,
    });
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get("fields")).toContain(
      "like_count,comments_count",
    );
  });

  it("retries Instagram enrichment when a post metric is rate limited", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/media")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "post-1",
                media_type: "IMAGE",
                timestamp: "2026-07-01T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      const status = url.searchParams.get("metric") === "views" ? 429 : 403;
      return new Response(JSON.stringify({ error: { message: "Metric unavailable" } }), { status });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchSocialContentInsightsPage(
        {
          id: "connection",
          provider: "instagram",
          provider_user_id: "account",
          provider_handle: "creator",
        },
        "token",
      ),
    ).rejects.toMatchObject({ status: 429, retryable: true });
  });

  it("keeps Threads posts when detailed insights are unavailable", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                id: "thread-1",
                text: "A thread worth revisiting",
                media_type: "TEXT_POST",
                permalink: "https://www.threads.net/@creator/post/thread-1",
                timestamp: "2026-07-01T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockImplementation(
        async () =>
          new Response(JSON.stringify({ error: { code: 10, message: "Metric unavailable" } }), {
            status: 403,
          }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const items = await fetchSocialContentInsights(
      {
        id: "connection",
        provider: "threads",
        provider_user_id: "threads-user",
        provider_handle: "creator",
      },
      "token",
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      remotePostId: "thread-1",
      caption: "A thread worth revisiting",
    });
  });

  it("bounds Instagram enrichment and returns an opaque resumable cursor", async () => {
    const media = Array.from({ length: 7 }, (_, index) => ({
      id: `post-${index + 1}`,
      media_type: "IMAGE",
      timestamp: "2026-07-01T00:00:00.000Z",
    }));
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/media")) {
        return new Response(
          JSON.stringify({ data: media, paging: { cursors: { after: "page-2" } } }),
          { status: 200 },
        );
      }
      return Response.json({
        data: url.searchParams
          .get("metric")
          ?.split(",")
          .map((name) => ({ name, total_value: { value: 1 } })),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "instagram",
        provider_user_id: "account",
        provider_handle: "creator",
      },
      "secret-access-token",
    );

    expect(page.content).toHaveLength(6);
    expect(fetchMock).toHaveBeenCalledTimes(25);
    expect(page.nextCursor).toBeTruthy();
    expect(page.nextCursor).not.toContain("secret-access-token");
    expect(page.nextCursor).not.toContain("graph.instagram.com");
  });

  it("requests current Facebook post metrics without deprecated fields", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      const fields = url.searchParams.get("fields") || "";
      expect(fields).toContain("post_media_view");
      expect(fields).toContain("post_total_media_view_unique");
      expect(fields).not.toContain("post_impressions");
      expect(fields).not.toContain("post_engaged_users");
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "page_post",
              created_time: "2026-07-01T00:00:00.000Z",
              reactions: { summary: { total_count: 4 } },
              comments: { summary: { total_count: 2 } },
              shares: { count: 1 },
              insights: {
                data: [
                  { name: "post_media_view", values: [{ value: 80 }] },
                  { name: "post_total_media_view_unique", values: [{ value: 60 }] },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "facebook",
        provider_user_id: "page",
        provider_handle: "creator",
        scopes: ["read_insights"],
      },
      "token",
    );

    expect(page.content[0]).toMatchObject({
      views: 80,
      reach: 60,
      impressions: null,
      engagements: 7,
      likes: 4,
    });
  });

  it("imports Facebook base post engagement without Page Insights scope", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const fields = new URL(String(input)).searchParams.get("fields") || "";
      expect(fields).not.toContain("insights");
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "page_post",
              created_time: "2026-07-01T00:00:00.000Z",
              reactions: { summary: { total_count: 4 } },
              comments: { summary: { total_count: 2 } },
              shares: { count: 1 },
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "facebook",
        provider_user_id: "page",
        provider_handle: "creator",
        scopes: [],
      },
      "token",
    );

    expect(page.content[0]).toMatchObject({
      views: null,
      reach: null,
      engagements: 7,
      likes: 4,
      comments: 2,
      shares: 1,
    });
  });

  it("skips LinkedIn posts with missing dates before analytics fan-out", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/rest/posts") {
        return new Response(
          JSON.stringify({
            elements: [
              { id: "missing-date", commentary: "Do not fabricate this date" },
              {
                id: "dated",
                commentary: "Keep this post",
                publishedAt: Date.parse("2026-07-01T00:00:00.000Z"),
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "linkedin",
        provider_user_id: "urn:li:person:creator",
        provider_handle: "creator",
        scopes: ["r_member_social", "r_member_postAnalytics"],
      },
      "token",
    );

    expect(page.content.map((item) => item.remotePostId)).toEqual(["dated"]);
    expect(page.content[0]?.publishedAt).toBe("2026-07-01T00:00:00.000Z");
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("ends LinkedIn content import cleanly when analytics scopes are unavailable", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "linkedin",
        provider_user_id: "urn:li:person:creator",
        provider_handle: "creator",
        scopes: ["openid", "profile"],
      },
      "token",
    );

    expect(page).toEqual({ content: [], nextCursor: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches only new X posts and uses public metrics without a second read", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.pathname).toContain("/users/x-user/tweets");
      expect(url.searchParams.get("since_id")).toBe("12345");
      expect(url.searchParams.get("tweet.fields")).toContain("public_metrics");
      expect(url.searchParams.get("tweet.fields")).not.toContain("organic_metrics");
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "tweet-1",
              text: "Public post",
              created_at: "2026-07-01T00:00:00.000Z",
              public_metrics: {
                like_count: 4,
                reply_count: 2,
                retweet_count: 1,
                quote_count: 1,
                impression_count: 80,
              },
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "twitter",
        provider_user_id: "x-user",
        provider_handle: "creator",
        latestIndexedPostId: "12345",
      },
      "token",
    );

    expect(page.content).toHaveLength(1);
    expect(page.content[0]).toMatchObject({
      impressions: 80,
      likes: 4,
      comments: 2,
      shares: 2,
      engagements: 8,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("caps an X archive import at 100 posts and preserves the incremental baseline", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = new URL(String(input));
        urls.push(url);
        return new Response(
          JSON.stringify({
            data: Array.from({ length: 25 }, (_, index) => ({
              id: String(urls.length * 100 + index),
              text: "Post",
              created_at: "2026-07-01T00:00:00.000Z",
            })),
            meta: { next_token: `page-${urls.length + 1}` },
          }),
          { status: 200 },
        );
      }),
    );
    const connection = {
      id: "connection",
      provider: "twitter",
      provider_user_id: "x-user",
      provider_handle: "creator",
      latestIndexedPostId: "12345",
    };
    let cursor: string | null = null;
    let posts = 0;
    for (let pageNumber = 0; pageNumber < 4; pageNumber += 1) {
      const page = await fetchSocialContentInsightsPage(connection, "token", cursor);
      posts += page.content.length;
      cursor = page.nextCursor;
    }
    expect(posts).toBe(100);
    expect(cursor).toBeNull();
    expect(urls).toHaveLength(4);
    expect(urls.every((url) => url.searchParams.get("since_id") === "12345")).toBe(true);
  });

  it("refreshes existing X post metrics on one recent page even without new posts", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.searchParams.has("since_id")).toBe(false);
      expect(url.searchParams.get("max_results")).toBe("10");
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "12345",
              created_at: "2026-12-01T00:00:00Z",
              public_metrics: { like_count: 20, impression_count: 1000 },
            },
          ],
          meta: { next_token: "older-posts" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "twitter",
        provider_user_id: "123",
        provider_handle: "creator",
        latestIndexedPostId: "12345",
        initialImportComplete: true,
      },
      "token",
    );
    expect(page.content[0]).toMatchObject({ remotePostId: "12345", likes: 20, impressions: 1000 });
    expect(page.nextCursor).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("keeps Reddit score in engagements without labeling it as likes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: {
              children: [
                {
                  data: {
                    name: "t3_post",
                    title: "A useful post",
                    created_utc: 1_783_036_800,
                    score: 12,
                    num_comments: 3,
                    is_self: true,
                  },
                },
              ],
              after: null,
            },
          }),
          { status: 200 },
        ),
      ),
    );

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "reddit",
        provider_user_id: "reddit-user",
        provider_handle: "creator",
      },
      "token",
    );

    expect(page.content[0]).toMatchObject({ likes: null, comments: 3, engagements: 15 });
  });

  it("loads YouTube uploads from the stored OAuth channel instead of an account default", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/channels")) {
        expect(url.searchParams.get("id")).toBe("stored-channel");
        expect(url.searchParams.has("mine")).toBe(false);
        return new Response(
          JSON.stringify({
            items: [{ contentDetails: { relatedPlaylists: { uploads: "uploads-playlist" } } }],
          }),
          { status: 200 },
        );
      }
      if (url.pathname.endsWith("/playlistItems")) {
        return new Response(
          JSON.stringify({ items: [{ contentDetails: { videoId: "video-1" } }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "video-1",
              snippet: { title: "Recent upload", publishedAt: "2026-08-06T05:34:33.000Z" },
              statistics: { viewCount: "1200", likeCount: "40", commentCount: "5" },
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchSocialContentInsightsPage(
      {
        id: "connection",
        provider: "youtube",
        provider_user_id: "stored-channel",
        provider_handle: "creator",
        scopes: ["https://www.googleapis.com/auth/youtube.readonly"],
      },
      "token",
    );

    expect(page.content[0]).toMatchObject({
      remotePostId: "video-1",
      views: 1200,
      likes: 40,
      comments: 5,
      engagements: 45,
    });
  });
});

it("keeps Facebook posts when the optional insights expansion is rejected", async () => {
  const fetchMock = vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    return url.searchParams.get("fields")?.includes("insights.metric")
      ? new Response(JSON.stringify({ error: { message: "Metric unavailable" } }), { status: 400 })
      : new Response(
          JSON.stringify({
            data: [
              {
                id: "fb-1",
                message: "Still available",
                created_time: "2026-09-01T00:00:00Z",
                reactions: { summary: { total_count: 3 } },
              },
            ],
          }),
        );
  });
  vi.stubGlobal("fetch", fetchMock);
  const result = await fetchSocialContentInsightsPage(
    { id: "fb", provider: "facebook", provider_user_id: "page", scopes: ["read_insights"] },
    "test-token",
  );
  expect(result.content[0]).toMatchObject({ caption: "Still available", likes: 3, views: null });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("keeps supported Threads metrics when shares is rejected", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      const metric = url.searchParams.get("metric");
      if (!metric)
        return new Response(
          JSON.stringify({ data: [{ id: "thread", timestamp: "2026-09-01T00:00:00Z" }] }),
        );
      return metric === "shares"
        ? new Response(JSON.stringify({ error: { message: "Not supported" } }), { status: 400 })
        : new Response(JSON.stringify({ data: [{ name: metric, total_value: { value: 5 } }] }));
    }),
  );
  const result = await fetchSocialContentInsightsPage(
    { id: "th", provider: "threads", provider_user_id: "person" },
    "test-token",
  );
  expect(result.content[0]).toMatchObject({
    views: 5,
    likes: 5,
    comments: 5,
    shares: 10,
    engagements: 20,
  });
});

it("carries the archive cursor across bounded refresh jobs", async () => {
  const fetcher = vi.fn(async (input: string | URL) => {
    const page = Number(new URL(String(input)).searchParams.get("after") || "0");
    return Response.json({
      data: [{ id: `post-${page}`, created_time: "2026-10-01T12:00:00Z" }],
      paging: { cursors: { after: String(page + 1) } },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  const connection = { id: "conn", provider: "facebook", provider_user_id: "page" };
  let page = await fetchSocialContentInsightsPage(
    { ...connection, initialImportComplete: true },
    "token",
    null,
    true,
  );
  expect(page.nextCursor).toBeNull();
  let cursor = page.archiveCursor;
  for (let index = 1; index < 5; index++) {
    page = await fetchSocialContentInsightsPage(connection, "token", cursor, true);
    expect(page.content[0].remotePostId).toBe(`post-${index}`);
    cursor = page.nextCursor;
  }
  expect(page.nextCursor).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(5);
  const resumed = await fetchSocialContentInsightsPage(
    connection,
    "token",
    page.archiveCursor,
    true,
  );
  expect(resumed.content[0].remotePostId).toBe("post-5");
});

it("keeps measured zeroes and fractional Reel skip rate and watch time", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      const requested = url.searchParams.get("metric");
      if (!requested)
        return Response.json({
          data: [
            {
              id: "reel",
              media_type: "VIDEO",
              media_product_type: "REELS",
              timestamp: "2026-10-01T12:00:00Z",
              like_count: 0,
              comments_count: 0,
              media_url: "https://scontent.cdninstagram.com/reel.mp4",
            },
          ],
        });
      const values: Record<string, number> = {
        reels_skip_rate: 36.45,
        ig_reels_avg_watch_time: 2_450,
        ig_reels_video_view_total_time: 20_000,
        reposts: 0,
      };
      return Response.json({
        data: requested.split(",").map((name) => ({
          name,
          values: [{ value: values[name] ?? 0 }],
        })),
      });
    }),
  );
  const { content } = await fetchSocialContentInsightsPage(
    { id: "ig", provider: "instagram", provider_user_id: "account" },
    "token",
  );
  expect(content[0]).toMatchObject({
    thumbnailUrl: null,
    likes: 0,
    comments: 0,
    shares: 0,
    detailMetrics: { skipRate: 36.45, averageWatchSeconds: 2.45, watchSeconds: 20, reposts: 0 },
  });
  expect(content[0].detailMetrics?.follows).toBeUndefined();
});

it("refreshes only the recent page after the first import", async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      data: [],
      paging: { cursors: { after: "more" }, next: "https://graph.facebook.com/next" },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  await fetchSocialContentInsights(
    { id: "conn", provider: "facebook", provider_user_id: "page", initialImportComplete: true },
    "token",
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("retains supported Reel metrics when skip rate or crossposted metrics are unavailable", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const metric = url.searchParams.get("metric");
    if (!metric)
      return Response.json({
        data: [
          {
            id: "reel",
            media_type: "VIDEO",
            media_product_type: "REELS",
            timestamp: "2026-12-01T00:00:00Z",
            like_count: 4,
            comments_count: 2,
          },
        ],
      });
    if (
      metric
        .split(",")
        .some((name) =>
          ["reels_skip_rate", "total_views", "facebook_views", "crossposted_views"].includes(name),
        )
    )
      return Response.json(
        { error: { message: "Metric unavailable", code: 100 } },
        { status: 400 },
      );
    const values: Record<string, number> = {
      views: 123,
      reach: 90,
      total_interactions: 9,
      saved: 1,
      shares: 2,
      likes: 4,
      comments: 2,
      ig_reels_avg_watch_time: 2450,
      ig_reels_video_view_total_time: 20000,
      reposts: 0,
    };
    return Response.json({
      data: metric.split(",").map((name) => ({ name, values: [{ value: values[name] }] })),
    });
  });
  vi.stubGlobal("fetch", fetcher);
  const { content } = await fetchSocialContentInsightsPage(
    { id: "ig", provider: "instagram", provider_user_id: "42" },
    "token",
  );
  expect(content[0]).toMatchObject({
    views: 123,
    reach: 90,
    engagements: 9,
    detailMetrics: { averageWatchSeconds: 2.45, watchSeconds: 20, reposts: 0 },
  });
  expect(content[0].detailMetrics?.skipRate).toBeUndefined();
  expect(content[0].detailMetrics?.facebookViews).toBeUndefined();
  expect(
    fetcher.mock.calls.filter(
      ([input]) => new URL(String(input)).searchParams.get("metric") === "ig_reels_avg_watch_time",
    ),
  ).toHaveLength(1);
});

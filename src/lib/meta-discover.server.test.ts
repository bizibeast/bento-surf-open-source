import { afterEach, expect, it, vi } from "vitest";
import { connectedMetaPosts } from "./content-discover-free-search.server";
import { canUseMetaDiscover } from "./meta-discover-access.server";
afterEach(() => {
  vi.unstubAllEnvs();
});
it("requires an allowlisted actor in their own workspace", () => {
  vi.stubEnv("META_DISCOVER_TEST_USER_IDS", "tester");
  expect(canUseMetaDiscover("tester", "tester")).toBe(true);
  expect(canUseMetaDiscover("other", "tester")).toBe(false);
  expect(canUseMetaDiscover("tester", "other")).toBe(false);
  expect(canUseMetaDiscover("other", "other")).toBe(false);
});
it("looks up the selected Page's linked Instagram account and deduplicates top and recent", async () => {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer private");
    expect(url.hostname).toBe("graph.facebook.com");
    if (url.pathname.endsWith("/123"))
      return Response.json({ instagram_business_account: { id: "456" } });
    expect(url.searchParams.get("user_id")).toBe("456");
    if (url.pathname.endsWith("ig_hashtag_search")) {
      expect(url.searchParams.get("q")).toBe("gardening");
      return Response.json({ data: [{ id: "789" }] });
    }
    return Response.json({
      data: [
        {
          caption: "Gardening",
          permalink: "https://www.instagram.com/p/example/",
          timestamp: new Date().toISOString(),
        },
      ],
    });
  });
  expect(
    await connectedMetaPosts("Instagram", "123", "private", "#Gardening", fetcher),
  ).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledTimes(4);
});
it("never falls back on rejected Threads access", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
  await expect(
    connectedMetaPosts("Threads", "123", "private", "software tools", fetcher),
  ).rejects.toThrow("Meta discovery");
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [url] of fetcher.mock.calls)
    expect(new URL(String(url)).searchParams.get("q")).toBe("software tools");
});
it("keeps only explicitly published Page-owned posts", async () => {
  const post = {
    message: "Post",
    from: { id: "123" },
    is_published: true,
    permalink_url: "https://www.facebook.com/example/posts/123",
  };
  const posts = await connectedMetaPosts("Facebook", "123", "private", "", async () =>
    Response.json({
      data: [post, { ...post, is_published: false }, { ...post, from: { id: "2" } }],
    }),
  );
  expect(posts).toHaveLength(1);
  expect(posts[0].stats?.likes).toBeNull();
});
it("uses the official public profile posts endpoint for exact handles only", async () => {
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1.0/profile_lookup")
      return Response.json({
        username: "threads",
        profile_picture_url: "https://scontent.cdninstagram.com/photo.jpg",
      });
    expect(url.origin + url.pathname).toBe("https://graph.threads.com/v1.0/profile_posts");
    expect(url.searchParams.get("username")).toBe("threads");
    const post = {
      username: "threads",
      text: "Announcement",
      permalink: "https://www.threads.com/@threads/post/abc",
      timestamp: new Date().toISOString(),
    };
    return Response.json({
      data: [
        post,
        { ...post, username: "unrelated", permalink: "https://www.threads.com/@other/post/def" },
      ],
    });
  });
  expect(await connectedMetaPosts("Threads", "123", "test", "@Threads", fetcher)).toMatchObject([
    { author: "@threads", authorAvatarUrl: "https://scontent.cdninstagram.com/photo.jpg" },
  ]);
  await expect(
    connectedMetaPosts("Threads", "123", "test", "@threads/path", fetcher),
  ).rejects.toThrow("Invalid Threads username");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("rejects redirects before sending any credentials to a second host", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 307, headers: { Location: "https://example.org/" } }),
  );
  await expect(connectedMetaPosts("Instagram", "123", "test", "software", fetcher)).rejects.toThrow(
    "307",
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][1]?.redirect).toBe("manual");
});
it("allows time for a live hashtag lookup and bounds the entire search", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  try {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/123"))
        return Response.json({ instagram_business_account: { id: "456" } });
      if (path.endsWith("ig_hashtag_search")) return Response.json({ data: [{ id: "789" }] });
      return Response.json({ data: [] });
    });
    await connectedMetaPosts("Instagram", "123", "test", "software", fetcher);
    expect(timeout.mock.calls.filter(([ms]) => ms === 10000)).toHaveLength(4);
    expect(timeout).toHaveBeenCalledWith(18000);
  } finally {
    timeout.mockRestore();
  }
});

it("keeps Instagram carousel media ordered and rejects off-platform assets", async () => {
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/123"))
      return Response.json({ instagram_business_account: { id: "456" } });
    if (url.pathname.endsWith("/ig_hashtag_search"))
      return Response.json({ data: [{ id: "789" }] });
    expect(url.searchParams.get("fields")).toContain("children{media_type,media_url}");
    return Response.json({
      data: [
        {
          permalink: "https://www.instagram.com/p/abc123",
          caption: "Tutorial",
          media_type: "CAROUSEL_ALBUM",
          children: {
            data: [
              { media_type: "IMAGE", media_url: "https://s.cdninstagram.com/a.jpg" },
              { media_type: "VIDEO", media_url: "https://s.fbcdn.net/video.mp4?sig=ok" },
              { media_type: "IMAGE", media_url: "https://untrusted.test/a.jpg" },
              {
                media_type: "IMAGE",
                media_url: "https://s.cdninstagram.com/a.jpg?access_token=secret",
              },
            ],
          },
        },
      ],
    });
  });
  const result = await connectedMetaPosts("Instagram", "123", "test", "software", fetcher);
  expect(result[0].mediaType).toBe("carousel");
  expect(result[0].media?.map((x) => x.type)).toEqual(["image", "video"]);
});

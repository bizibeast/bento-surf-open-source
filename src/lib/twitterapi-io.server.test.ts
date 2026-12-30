import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTwitterApiIoProfile, fetchTwitterApiIoTimeline } from "./twitterapi-io.server";
import { fetchSocialContentInsightsPage } from "./social-content-insights.server";
import { reserveProviderUsage } from "./provider-budget.server";

vi.mock("./provider-budget.server", async (original) => ({
  ...(await original<typeof import("./provider-budget.server")>()),
  reserveProviderUsage: vi.fn().mockResolvedValue(undefined),
}));

beforeEach(() => {
  vi.stubEnv("X_ANALYTICS_PROVIDER", "twitterapi_io");
  vi.stubEnv("X_ANALYTICS_READS_ENABLED", "true");
  vi.stubEnv("TWITTERAPI_IO_API_KEY", "test-only");
  vi.mocked(reserveProviderUsage).mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const tweet = {
  id: "123",
  author: { id: "42" },
  createdAt: "Mon Dec 07 12:00:00 +0000 2026",
  text: "Owned post",
  likeCount: 10,
  replyCount: 2,
  retweetCount: 3,
  quoteCount: 1,
  bookmarkCount: 0,
  viewCount: "1234",
};
const timeline = (tweets = [tweet], cursor = "older") => ({
  status: "success",
  code: 0,
  data: { tweets },
  has_next_page: Boolean(cursor),
  next_cursor: cursor,
});

describe("bounded TwitterAPI.io analytics", () => {
  it("reserves before every request, uses stable IDs, and preserves public metric meanings", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(reserveProviderUsage).toHaveBeenCalledWith("x_analytics_read_units", 1);
      const url = new URL(String(input));
      expect(url.hostname).toBe("api.twitterapi.io");
      expect(url.searchParams.get("userId")).toBe("42");
      expect(url.searchParams.get("includeReplies")).toBe("false");
      expect(new Headers(init?.headers).get("X-API-Key")).toBe("test-only");
      return Response.json(timeline());
    });
    vi.stubGlobal("fetch", fetcher);
    const connection = {
      id: "conn",
      provider: "twitter",
      provider_user_id: "42",
      provider_handle: "owner",
      initialImportComplete: true,
    };
    const recent = await fetchSocialContentInsightsPage(connection, "unused", null, true);
    expect(recent.content[0]).toMatchObject({
      remotePostId: "123",
      impressions: 1234,
      views: null,
      reach: null,
      likes: 10,
      comments: 2,
      shares: 4,
      saves: 0,
      engagements: 16,
      publishedAt: "2026-12-07T12:00:00.000Z",
    });
    expect(recent.nextCursor).toBeNull();
    expect(recent.archiveCursor).toBeTruthy();
    const older = await fetchSocialContentInsightsPage(
      { ...connection, initialImportComplete: false },
      "",
      recent.archiveCursor,
      true,
    );
    expect(older.nextCursor).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get("cursor")).toBe("older");
  });

  it("deduplicates and excludes replies, retweets, and another author's posts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          timeline([
            tweet,
            tweet,
            { ...tweet, id: "124", author: { id: "99" } },
            { ...tweet, id: "125", isReply: true },
            { ...tweet, id: "126", isRetweet: true },
          ] as (typeof tweet)[]),
        ),
      ),
    );
    expect((await fetchTwitterApiIoTimeline("42")).data).toHaveLength(1);
  });

  it("uses profile counts only when the returned account ID matches", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          status: "success",
          users: [{ id: "42", followers: 655, following: 20, statusesCount: 715 }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ status: "success", users: [{ id: "99", followers: 9999 }] }),
      );
    vi.stubGlobal("fetch", fetcher);
    expect(await fetchTwitterApiIoProfile("42")).toEqual({
      followers_count: 655,
      following_count: 20,
      tweet_count: 715,
    });
    await expect(fetchTwitterApiIoProfile("42")).rejects.toThrow("connected X account");
  });

  it("makes no network request when the budget or key is unavailable", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    vi.mocked(reserveProviderUsage).mockRejectedValueOnce(new Error("budget exhausted"));
    await expect(fetchTwitterApiIoTimeline("42")).rejects.toThrow("budget exhausted");
    vi.stubEnv("TWITTERAPI_IO_API_KEY", "");
    await expect(fetchTwitterApiIoProfile("42")).rejects.toThrow("key is not configured");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never falls back to official paid reads on credit or rate-limit errors", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 402 }))
      .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { "retry-after": "10" } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(fetchTwitterApiIoTimeline("42")).rejects.toMatchObject({
      retryable: false,
      status: 402,
    });
    await expect(fetchTwitterApiIoTimeline("42")).rejects.toMatchObject({
      retryable: true,
      retryAfterSeconds: 10,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

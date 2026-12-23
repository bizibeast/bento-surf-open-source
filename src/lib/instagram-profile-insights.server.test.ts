import { describe, expect, it, vi } from "vitest";
import {
  fetchInstagramProfileMetrics,
  instagramInsightBreakdowns,
} from "./instagram-profile-insights.server";
import { ProviderError } from "./social-publisher.server";

const now = new Date("2026-12-08T10:00:00Z");
const connection = { provider_user_id: "1234", scopes: ["instagram_business_manage_insights"] };
const cached = {
  fetchedAt: now.toISOString(),
  periods: {
    7: { since: now.toISOString(), until: now.toISOString(), breakdowns: [] },
    30: { since: now.toISOString(), until: now.toISOString(), breakdowns: [] },
  },
  onlineFollowers: [],
  onlineFollowersDate: null,
};
const total = (name: string, value = 0) => ({ name, total_value: { value } });
const split = (name: string, dimension: string, rows: [string, number][]) => ({
  name,
  total_value: {
    breakdowns: [
      {
        dimension_keys: [dimension],
        results: rows.map(([label, value]) => ({ dimension_values: [label], value })),
      },
    ],
  },
});

describe("Instagram profile insights", () => {
  it("recovers valid metrics from a rejected group and preserves zero and fractional values", async () => {
    const read = vi.fn(async (url: URL) => {
      const names = url.searchParams.get("metric")!.split(",");
      if (names.includes("reposts"))
        throw new ProviderError("Unsupported metric", "100", false, 400);
      if (names[0] === "follows_and_unfollows")
        return {
          data: [
            split(names[0], "follow_type", [
              ["FOLLOWER", 11],
              ["NON_FOLLOWER", 3],
            ]),
          ],
        };
      return { data: names.map((name) => total(name, name === "views" ? 100 : 0)) };
    });
    const result = await fetchInstagramProfileMetrics(connection, "token", read, cached, now);
    expect(result[7]).toMatchObject({
      views: 100,
      likes: 0,
      storyReplies: 0,
      profileLinkTaps: 0,
      follows: 11,
      unfollows: 3,
    });
    expect(result[7]).not.toHaveProperty("reposts");
    expect(result[90]).toMatchObject({ views: 300, likes: 0 });
    expect(result[90]).not.toHaveProperty("reach");
    expect(result[90]).not.toHaveProperty("engagedAccounts");
    expect(read).toHaveBeenCalledTimes(52);
  });

  it("isolates unsupported details and uses the correct host, timeframe, and explicit breakdown dimensions", async () => {
    const read = vi.fn(async (url: URL) => {
      const names = url.searchParams.get("metric")!.split(",");
      const dimension = url.searchParams.get("breakdown");
      if (names[0] === "reached_audience_demographics") return { data: [] };
      if (names[0] === "online_followers")
        return {
          data: [
            {
              name: names[0],
              values: [
                { end_time: "2026-12-07T00:00:00Z", value: { 0: 0, 12: 45, 24: 999, bad: 999 } },
              ],
            },
          ],
        };
      return {
        data: names.map((name) =>
          dimension
            ? split(name, dimension, [
                ["REELS", 17],
                ["STORY", 0],
              ])
            : total(name, 30),
        ),
      };
    });
    const result = await fetchInstagramProfileMetrics(
      { ...connection, scopes: ["instagram_manage_insights"] },
      "token",
      read,
      undefined,
      now,
    );
    const urls = read.mock.calls.map(([url]) => url);
    expect(urls.every((url) => url.host === "graph.facebook.com")).toBe(true);
    expect(
      urls.filter((url) => url.searchParams.get("metric")!.includes("demographics")),
    ).toHaveLength(24);
    for (const url of urls.filter((url) =>
      url.searchParams.get("metric")!.includes("demographics"),
    )) {
      expect(url.searchParams.get("period")).toBe("lifetime");
      expect(["this_week", "this_month"]).toContain(url.searchParams.get("timeframe"));
      expect(url.searchParams.has("since")).toBe(false);
      expect(url.searchParams.has("until")).toBe(false);
    }
    expect(
      result.breakdowns?.periods[7].breakdowns.find(
        (b) => b.metric === "views" && b.dimensions[0] === "follower_type",
      )?.values[1],
    ).toEqual({ labels: ["STORY"], value: 0 });
    expect(
      result.breakdowns?.periods[7].breakdowns.some(
        (b) => b.metric === "reached_audience_demographics",
      ),
    ).toBe(false);
    expect(result.breakdowns?.onlineFollowers).toEqual([
      { hour: 0, value: 0 },
      { hour: 12, value: 45 },
    ]);
    expect(result.breakdowns?.periods[7].since).toBe("2026-12-01T00:00:00.000Z");
    expect(result.breakdowns?.periods[30].since).toBe("2026-11-08T00:00:00.000Z");
    expect(read.mock.calls.length).toBeLessThanOrEqual(41);
  });

  it("reuses fresh breakdowns while refreshing totals and never spends reads on browser filters", async () => {
    const read = vi.fn(async (url: URL) => ({
      data: url.searchParams
        .get("metric")!
        .split(",")
        .map((name) => total(name)),
    }));
    const result = await fetchInstagramProfileMetrics(connection, "token", read, cached, now);
    expect(result.breakdowns).toEqual(cached);
    expect(read).toHaveBeenCalledTimes(8);
    expect(read.mock.calls.every(([url]) => url.host === "graph.instagram.com")).toBe(true);
  });

  it.each([401, 429, 500])(
    "propagates HTTP %s instead of treating failure as empty analytics",
    async (status) => {
      const read = vi
        .fn()
        .mockRejectedValue(new ProviderError("Meta failed", "error", status >= 429, status));
      await expect(
        fetchInstagramProfileMetrics(connection, "token", read, undefined, now),
      ).rejects.toThrow("Meta failed");
      expect(read).toHaveBeenCalledTimes(1);
    },
  );

  it("bounds a completely unsupported account without manufacturing zeros", async () => {
    const read = vi.fn().mockResolvedValue({ data: [] });
    const result = await fetchInstagramProfileMetrics(connection, "token", read, undefined, now);
    expect(result[30]).toEqual({});
    expect(result.breakdowns?.periods[30].breakdowns).toEqual([]);
    expect(read).toHaveBeenCalledTimes(99);
  });

  it.each(["102", "190", "4", "17", "32", "613", "80001", "80002", "80004"])(
    "stops Graph HTTP 400 error %s without issuing fallback probes",
    async (code) => {
      const read = vi
        .fn()
        .mockRejectedValue(new ProviderError("Meta rejected this read", code, false, 400));
      await expect(
        fetchInstagramProfileMetrics(connection, "token", read, undefined, now),
      ).rejects.toMatchObject({
        code,
        retryable: !["102", "190"].includes(code),
      });
      expect(read).toHaveBeenCalledTimes(1);
    },
  );

  it("discards malformed/negative data and keeps decimal values and reported zeros", () => {
    expect(
      instagramInsightBreakdowns({
        data: [
          split("views", "media_product_type", [
            ["REELS", 5.5],
            ["STORY", 0],
            ["BAD", -2],
          ]),
        ],
      })[0].values,
    ).toEqual([
      { labels: ["REELS"], value: 5.5 },
      { labels: ["STORY"], value: 0 },
    ]);
  });
});

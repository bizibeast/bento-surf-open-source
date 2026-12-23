import { expect, it, vi } from "vitest";
import { manageConnectedPosts, trendingTopics } from "./meta-management.server";
import { operation } from "./meta-operation";
const remove = { action: "delete", postId: "777", confirmed: true } as const;
it.each(["Instagram", "Facebook", "Threads"] as const)(
  "checks %s ownership before deleting the selected item",
  async (platform) => {
    const postId = platform === "Facebook" ? "123_777" : "777";
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const u = new URL(String(input));
      expect(u.searchParams.has("access_token")).toBe(false);
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test");
      if (init?.method === "DELETE") {
        expect(u.pathname.endsWith("/" + postId)).toBe(true);
        return Response.json(
          platform === "Facebook" ? { success: true } : { success: true, deleted_id: postId },
        );
      }
      if (u.pathname.endsWith("/123"))
        return Response.json({ instagram_business_account: { id: "789" } });
      if (platform === "Instagram") expect(u.pathname.endsWith("/789/media")).toBe(true);
      return Response.json({ data: [{ id: postId, from: { id: "123" }, is_published: true }] });
    });
    await expect(
      manageConnectedPosts(platform, "123", "test", { ...remove, postId }, fetcher),
    ).resolves.toEqual([]);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  },
);
it("rejects unconfirmed, foreign, malformed and unpublished targets", async () => {
  expect(operation.safeParse({ ...remove, confirmed: false }).success).toBe(false);
  expect(operation.safeParse({ ...remove, postId: "../me" }).success).toBe(false);
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      data: [
        { id: "123_777", from: { id: "999" }, is_published: true },
        { id: "123_888", from: { id: "123" }, is_published: false },
      ],
    }),
  );
  for (const postId of ["123_777", "123_888", "123_111"])
    await expect(
      manageConnectedPosts("Facebook", "123", "test", { ...remove, postId }, fetcher),
    ).rejects.toThrow();
  expect(fetcher.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
});
it("rejects mismatched confirmation and never retries", async () => {
  const fetcher = vi.fn<typeof fetch>(async (_, init) =>
    Response.json(
      init?.method === "GET" ? { data: [{ id: "777" }] } : { success: true, deleted_id: "778" },
    ),
  );
  await expect(manageConnectedPosts("Threads", "123", "test", remove, fetcher)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it.each([true, false])("revalidates top-level reply before hide=%s", async (hide) => {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    if (init?.method === "POST") {
      expect(String(input)).toMatch(/\/333\/manage_reply$/);
      expect(String(init.body)).toBe("hide=" + hide);
      return Response.json({ success: true });
    }
    return Response.json({
      data: String(input).includes("/replies?")
        ? [{ id: "333", hide_status: hide ? "NOT_HUSHED" : "HIDDEN" }]
        : [{ id: "777" }],
    });
  });
  const op = { action: "moderate", postId: "777", replyId: "333", hide } as const;
  await expect(manageConnectedPosts("Threads", "123", "test", op, fetcher)).resolves.toEqual([]);
  await expect(
    manageConnectedPosts("Threads", "123", "test", { ...op, replyId: "334" }, fetcher),
  ).rejects.toThrow();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});
it("only requests supported trend markets and preserves Meta text", async () => {
  const trends = [{ trend_id: "123", title: "Current topic", description: "Original" }];
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ trends }));
  expect(await trendingTopics("US", "test", fetcher)).toEqual(trends);
  expect(String(fetcher.mock.calls[0][0])).toContain("country_code=US");
});
it("accepts read-only topics without a post retrieval ID", async () => {
  const trends = [{ title: "Topic" }];
  expect(await trendingTopics("JP", "test", async () => Response.json({ trends }))).toEqual(trends);
});
it("only surfaces numeric codes from a rejected trends request", async () => {
  await expect(
    trendingTopics("US", "test", async () =>
      Response.json({ error: { code: 10, message: "private" } }, { status: 403 }),
    ),
  ).rejects.toThrow(/^Meta returned HTTP 403 \(code 10\)\.$/);
});
it("never follows redirects with an app token and uses a Workers-compatible mode", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 302, headers: { Location: "https://example.org/" } }),
  );
  await expect(trendingTopics("US", "test", fetcher)).rejects.toThrow("HTTP 302");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][1]?.redirect).toBe("manual");
});

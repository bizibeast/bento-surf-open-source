import { expect, it, vi } from "vitest";
import { grantedDiscoveryScopes } from "./meta-grants.server";
const app = { clientId: "123", clientSecret: "fixture" };
it("preserves only confirmed scopes for the selected Threads identity", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      data: {
        is_valid: true,
        user_id: "77",
        scopes: ["threads_basic", "threads_delete", "threads_delete", "unrelated"],
      },
    }),
  );
  expect(await grantedDiscoveryScopes("threads", "test", app, "77", fetcher)).toEqual([
    "threads_basic",
    "threads_delete",
  ]);
  expect(fetcher.mock.calls[0][1]?.redirect).toBe("manual");
  expect(await grantedDiscoveryScopes("threads", "test", app, "88", fetcher)).toBeNull();
});
it("omits Facebook permissions declined at consent", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      data: [
        { permission: "instagram_basic", status: "granted" },
        { permission: "instagram_manage_contents", status: "declined" },
      ],
    }),
  );
  expect(await grantedDiscoveryScopes("facebook", "test", app, "77", fetcher)).toEqual([
    "instagram_basic",
  ]);
});
it("does not treat a rejected check as confirmed access", async () => {
  expect(
    await grantedDiscoveryScopes(
      "threads",
      "test",
      app,
      "77",
      async () => new Response(null, { status: 403 }),
    ),
  ).toBeNull();
});

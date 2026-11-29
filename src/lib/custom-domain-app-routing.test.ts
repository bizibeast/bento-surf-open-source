import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { customDomainAppRewrite, resolveCustomDomainRouting } from "./custom-domain-app-routing";
import { appPageSystemForSlug } from "./page-systems";

const appPaths = [
  "calendar",
  "store",
  "insights",
  "newsletters",
  "courses",
  "priority-dm",
  "community",
];

function routeTree(auth: () => void, publicPage: () => void) {
  const root = createRootRoute();
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: "_authenticated",
    beforeLoad: auth,
  });
  const appRoutes = appPaths.map((path) =>
    createRoute({ getParentRoute: () => authenticated, path }),
  );
  const publicRoute = createRoute({
    getParentRoute: () => root,
    path: "creator-app/$pageSlug",
    loader: publicPage,
  });
  return root.addChildren([authenticated.addChildren(appRoutes), publicRoute]);
}

describe("custom domain app routing", () => {
  it.each(appPaths)(
    "routes SSR and hydrated /%s to the public sibling without dashboard auth",
    async (slug) => {
      const auth = vi.fn();
      const publicPage = vi.fn();
      const tree = routeTree(auth, publicPage);
      for (const isServer of [true, false]) {
        const history = createMemoryHistory({ initialEntries: [`/${slug}?utm=creator`] });
        const router = createRouter({
          routeTree: tree,
          history,
          isServer,
          rewrite: customDomainAppRewrite("creator.example"),
          origin: "https://creator.example",
        });
        await router.load();
        expect(router.state.matches.map((match) => match.routeId)).toEqual([
          "__root__",
          "/creator-app/$pageSlug",
        ]);
        expect(router.state.location.pathname).toBe(`/creator-app/${slug}`);
        expect(history.location.href).toBe(`/${slug}?utm=creator`);
        expect(
          router.buildLocation({
            to: "/creator-app/$pageSlug",
            params: { pageSlug: slug },
            search: { utm: "creator" },
          }).publicHref,
        ).toBe(`/${slug}?utm=creator`);
      }
      expect(auth).not.toHaveBeenCalled();
      expect(publicPage).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["localhost", "127.0.0.1", "preview.example", "private.example"])(
    "preserves dashboard route matching on unverified %s",
    async (hostname) => {
      const auth = vi.fn();
      const router = createRouter({
        routeTree: routeTree(auth, vi.fn()),
        history: createMemoryHistory({ initialEntries: ["/courses"] }),
        rewrite: customDomainAppRewrite(null),
        origin: `https://${hostname}`,
      });
      await router.load();
      expect(router.state.matches.at(-1)?.routeId).toBe("/_authenticated/courses");
      expect(auth).toHaveBeenCalledOnce();
    },
  );

  it("rewrites only app page paths on a verified host, preserving unrelated private paths", () => {
    const rewrite = customDomainAppRewrite("creator.example");
    for (const path of [
      "/settings",
      "/library",
      "/access/token",
      "/api/health",
      "/community/settings",
      "/email-marketing",
    ]) {
      expect(rewrite?.input?.({ url: new URL(path, "https://creator.example") })?.toString()).toBe(
        `https://creator.example${path}`,
      );
    }
  });

  it("uses the trusted cached public domain resolver and refuses a mismatched/unverified host", async () => {
    const resolve = vi.fn().mockResolvedValue({ customDomain: "creator.example" });
    expect(await resolveCustomDomainRouting("localhost", resolve)).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    expect(await resolveCustomDomainRouting("creator.example", resolve)).toBe("creator.example");
    expect(resolve).toHaveBeenCalledWith({ data: { segments: [] } });
    expect(await resolveCustomDomainRouting("private.example", resolve)).toBeNull();
    resolve.mockResolvedValue(null);
    expect(await resolveCustomDomainRouting("creator.example", resolve)).toBeNull();
  });

  it("supports only the canonical Priority DM slug and the explicit legacy Newsletter alias", () => {
    expect(appPageSystemForSlug("priority-dm")).toBe("priority_dm");
    expect(appPageSystemForSlug("priority_dm")).toBeNull();
    expect(appPageSystemForSlug("newsletter")).toBe("newsletter");
  });
});

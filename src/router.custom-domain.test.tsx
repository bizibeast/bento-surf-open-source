import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  hostname: "creator.example",
  verified: true,
  auth: vi.fn(),
  resolve: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createIsomorphicFn: () => ({ server: (handler: () => string) => ({ client: () => handler }) }),
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHost: () => state.hostname }));
vi.mock("./lib/profile.functions", () => ({
  getPublicProfileForRequest: async (input: { data: { segments: string[] } }) => {
    state.resolve(input);
    return {
      customDomain: state.verified ? "creator.example" : null,
      notFound: false,
      profile: { username: "creator" },
      activePageSlug: input.data.segments[0] ?? null,
    };
  },
}));
vi.mock("./lib/open-graph", () => ({ publicPageHead: () => ({ meta: [] }) }));
vi.mock("./routes/$username", () => ({
  PublicProfileView: ({ data }: { data: { activePageSlug: string } }) => (
    <main>Public {data.activePageSlug}</main>
  ),
}));
vi.mock("./routeTree.gen", async () => {
  const { createRootRoute, createRoute } = await import("@tanstack/react-router");
  const { Route } = await import("./routes/creator-app.$pageSlug");
  const root = createRootRoute();
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: "_authenticated",
    beforeLoad: state.auth,
  });
  const courses = createRoute({
    getParentRoute: () => authenticated,
    path: "courses",
    component: () => <main>Private courses</main>,
  });
  const publicRoute = Route.update({
    getParentRoute: () => root,
    path: "/creator-app/$pageSlug",
  } as never);
  return { routeTree: root.addChildren([authenticated.addChildren([courses]), publicRoute]) };
});

import { getRouter } from "./router";

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.restoreAllMocks();
  state.hostname = "creator.example";
  state.verified = true;
});

describe("production router custom host construction", () => {
  it("hydrates the same public app canvas selected by SSR at the creator's visible URL", async () => {
    const server = await getRouter();
    server.update({
      history: createMemoryHistory({ initialEntries: ["/courses"] }),
      origin: "https://creator.example",
      isServer: true,
      context: server.options.context,
    });
    await server.load();
    expect(server.state.matches.at(-1)?.routeId).toBe("/creator-app/$pageSlug");
    const markup = renderToString(<RouterProvider router={server} />);
    expect(markup).toContain("Public ");
    expect(markup).toContain("courses");
    const client = await getRouter();
    const history = createMemoryHistory({ initialEntries: ["/courses"] });
    client.update({
      history,
      origin: "https://creator.example",
      isServer: false,
      context: client.options.context,
    });
    await client.load();
    // hydrateStart installs the SSR manifest before React hydration.
    client.ssr = { manifest: undefined };
    const container = document.createElement("div");
    container.innerHTML = markup;
    // Browser-executed TanStack ScriptOnce bootstrap tags remove themselves.
    container.querySelectorAll("script").forEach((script) => script.remove());
    document.body.appendChild(container);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const recover = vi.fn();
    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, <RouterProvider router={client} />, {
        onRecoverableError: recover,
      });
    });
    expect(container.textContent).toBe("Public courses");
    expect(history.location.href).toBe("/courses");
    expect(recover).not.toHaveBeenCalled();
    expect(state.auth).not.toHaveBeenCalled();
    expect(state.resolve).toHaveBeenCalledWith({ data: { segments: ["courses"] } });
    await act(async () => {
      root.unmount();
    });
  });

  it.each(["localhost", "private.example"])(
    "retains the authenticated dashboard on %s",
    async (hostname) => {
      state.hostname = hostname;
      state.verified = false;
      const router = await getRouter();
      router.update({
        history: createMemoryHistory({ initialEntries: ["/courses"] }),
        origin: `https://${hostname}`,
        isServer: true,
        context: router.options.context,
      });
      await router.load();
      expect(router.state.matches.at(-1)?.routeId).toBe("/_authenticated/courses");
      expect(state.auth).toHaveBeenCalledOnce();
      if (hostname === "localhost") expect(state.resolve).not.toHaveBeenCalled();
    },
  );
});

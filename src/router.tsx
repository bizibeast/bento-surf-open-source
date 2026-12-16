import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHost } from "@tanstack/react-start/server";
import { getPublicProfileForRequest } from "./lib/profile.functions";
import {
  customDomainAppRewrite,
  resolveCustomDomainRouting,
} from "./lib/custom-domain-app-routing";
import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { RoutePending } from "./components/RoutePending";
import { routeTree } from "./routeTree.gen";

const requestHostname = createIsomorphicFn()
  .server(() => getRequestHost())
  .client(() => window.location.hostname);

export const getRouter = async () => {
  const customDomain = await resolveCustomDomainRouting(
    requestHostname(),
    getPublicProfileForRequest,
  );
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 2 * 60_000,
        refetchOnWindowFocus: false,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient, customDomain },
    rewrite: customDomainAppRewrite(customDomain),
    scrollRestoration: true,
    defaultPreloadStaleTime: 30_000,
    defaultPendingComponent: RoutePending,
    defaultPendingMs: 1000,
    defaultPendingMinMs: 0,
  });

  return router;
};

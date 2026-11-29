import { clearCheckoutRecoveryOnReturn } from "@/lib/checkout-recovery";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  Asset,
  useTags,
  Scripts,
  redirect,
} from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo } from "react";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";

import appCss from "../styles.css?url";
import { HoverGuide } from "@/components/HoverGuide";
import { shouldInvalidateRouterForAuthEvent } from "@/lib/auth-route-refresh";
import { watchCheckoutExit } from "@/lib/checkout-tracking";
import { recordFirstLanding } from "@/lib/first-landing";
import { isReplayableProductPath, isTrackedProductPath } from "@/lib/posthog-paths";
import { safeWebMcpPathname, useWebMcpTools, webMcpResult } from "@/lib/webmcp";

// After a deploy, tabs loaded against the previous asset manifest 404 when they
// lazy-load a chunk (hashed filenames change), leaving dead UI - e.g. the dock's
// "+" silently failing to open the block picker. Vite surfaces those failures as
// vite:preloadError; reload once to pick up the fresh manifest.
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    const key = "chunk-reload-at";
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last < 30_000) return; // avoid reload loops
    sessionStorage.setItem(key, String(Date.now()));
    event.preventDefault();
    window.location.reload();
  });
}

function NotFoundComponent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const creator = pathname.match(/^\/(@[a-z0-9_]+)(?:\/|$)/i)?.[1];
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-display text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-medium">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist.
        </p>
        <div className="mt-6">
          <a
            href={creator ? "/" + creator : "/"}
            className="inline-flex items-center justify-center rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90"
          >
            {creator ? "Back to creator" : "Go home"}
          </a>
          <Link to="/explore" search={{}} className="ml-4 text-sm underline">
            Explore
          </Link>
          <Link to="/signup" className="ml-4 text-sm underline">
            Sign up
          </Link>
        </div>
      </div>
    </div>
  );
}

// A failed dynamic import after a deploy (hashed chunk 404s because the manifest
// changed) throws here rather than firing vite:preloadError. Reload once to fetch
// the current manifest instead of stranding the user on the error screen.
function isChunkLoadError(error: unknown) {
  const msg = error instanceof Error ? error.message : "";
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg)
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  const publicMessage =
    import.meta.env.DEV && error instanceof Error && error.message
      ? error.message
      : "This page could not load. Please try again.";

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isChunkLoadError(error)) {
      const key = "chunk-reload-at";
      const last = Number(sessionStorage.getItem(key) ?? 0);
      if (Date.now() - last >= 30_000) {
        sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
        return;
      }
    }
    void import("@/lib/posthog")
      .then(({ captureProductException }) => {
        captureProductException(error, {
          surface: "route_error_boundary",
          path: window.location.pathname,
        });
      })
      .catch((loadError) => {
        console.error("[Analytics] Error reporting could not load.", loadError);
      });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-medium">Something went wrong</h1>
        <p className="mt-2 text-sm text-muted-foreground">{publicMessage}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Try again
          </button>
          <a
            href="/"
            className="rounded-lg border border-input px-5 py-2.5 text-sm font-medium hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  customDomain?: string | null;
}>()({
  beforeLoad: ({ location }) => {
    // The browser cannot start sign-in or creator onboarding until these
    // build-time public values exist. Keep setup available without Supabase.
    if (
      location.pathname !== "/self-hosted-setup" &&
      (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
    ) {
      throw redirect({ to: "/self-hosted-setup" });
    }
  },
  head: ({ matches }) => {
    const publicOrigin = (import.meta.env.VITE_PUBLIC_URL || "http://localhost:8080").replace(
      /\/$/,
      "",
    );
    const previewImage = `${publicOrigin}/branding/bento-preview.png?v=20260727`;

    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "theme-color", content: "#f7f8fc" },
        {
          title: matches.some((match) => match.status === "notFound" || match._notFound)
            ? "Page not found | bento.surf"
            : "bento.surf - the creator business operating system",
        },
        {
          name: "description",
          content:
            "Run your creator page, store, bookings, posts, automations, courses, and community from one Bento.",
        },
        { name: "author", content: "bento.surf" },
        { property: "og:site_name", content: "bento.surf" },
        { property: "og:title", content: "bento.surf - run your creator business in one place" },
        {
          property: "og:description",
          content: "Replace a stack of creator tools with one storefront and operating system.",
        },
        { property: "og:type", content: "website" },
        { property: "og:image", content: previewImage },
        { property: "og:image:secure_url", content: previewImage },
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: "bento.surf logo" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:image", content: previewImage },
        { name: "twitter:image:alt", content: "bento.surf logo" },
        ...(import.meta.env.VITE_APP_ENV === "staging"
          ? [{ name: "robots", content: "noindex, nofollow, noarchive" }]
          : []),
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        { rel: "icon", href: "/favicon.ico?v=20260727", sizes: "any" },
        {
          rel: "icon",
          type: "image/png",
          sizes: "32x32",
          href: "/favicon-32x32.png?v=20260727",
        },
        {
          rel: "icon",
          type: "image/png",
          sizes: "16x16",
          href: "/favicon-16x16.png?v=20260727",
        },
        {
          rel: "apple-touch-icon",
          sizes: "180x180",
          href: "/apple-touch-icon.png?v=20260727",
        },
        { rel: "manifest", href: "/manifest.webmanifest?v=20260727" },
        {
          rel: "preload",
          href: "/fonts/inter-latin.woff2",
          as: "font",
          type: "font/woff2",
          crossOrigin: "anonymous",
        },
        {
          rel: "preload",
          href: "/fonts/instrument-serif-latin.woff2",
          as: "font",
          type: "font/woff2",
          crossOrigin: "anonymous",
        },
      ],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RouteHeadContent() {
  const tags = useTags();
  const nonce = useRouter().options.ssr?.nonce;
  const notFound = useRouterState({
    select: (state) =>
      state.matches.some((match) => match.status === "notFound" || match._notFound),
  });
  return (
    <>
      {tags.map((tag) => (
        <Asset
          {...(notFound && tag.tag === "title"
            ? { ...tag, children: "Page not found | bento.surf" }
            : tag)}
          key={JSON.stringify(tag)}
          nonce={nonce}
        />
      ))}
    </>
  );
}

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <RouteHeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const authenticatedWorkspace = useRouterState({
    select: (state) =>
      state.matches.some((match) => String(match.routeId).startsWith("/_authenticated")),
  });
  const rectangularUi = authenticatedWorkspace && pathname !== "/link";

  useEffect(() => {
    document.documentElement.classList.toggle("app-ui-rectangular", rectangularUi);
    document.documentElement.classList.toggle("app-native-selects", authenticatedWorkspace);
    return () =>
      document.documentElement.classList.remove("app-ui-rectangular", "app-native-selects");
  }, [rectangularUi, authenticatedWorkspace]);

  const webMcpTools = useMemo(
    () => [
      {
        name: "bento_get_current_page",
        title: "Get current Bento page",
        description:
          "Returns the current Bento page, browser title, and whether it is an authenticated creator workspace.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        execute: () =>
          webMcpResult("Loaded the current Bento page.", {
            path: safeWebMcpPathname(pathname),
            title: document.title,
            authenticatedWorkspace,
          }),
      },
    ],
    [authenticatedWorkspace, pathname],
  );
  useWebMcpTools(webMcpTools);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <a
          href="#main-content"
          className="fixed left-4 top-4 z-[100] -translate-y-24 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background shadow-lg transition-transform focus:translate-y-0 focus:outline-none focus:ring-2 focus:ring-ring"
        >
          Skip to main content
        </a>
        <ProductAnalyticsSync />
        <AuthSync />
        <div
          id="main-content"
          tabIndex={-1}
          className={
            [rectangularUi && "app-ui-rectangular", authenticatedWorkspace && "app-native-selects"]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          <Outlet />
        </div>
        <HoverGuide />
        <Toaster position="top-center" richColors />
      </ThemeProvider>
    </QueryClientProvider>
  );
}

function AuthSync() {
  const router = useRouter();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
      return;
    // Public marketing and creator pages live on this hostname and cannot
    // navigate into the signed-in workspace without switching to the app host.
    const publicHost = new URL(import.meta.env.VITE_PUBLIC_URL || location.origin).hostname;
    const appHost = new URL(import.meta.env.VITE_APP_URL || location.origin).hostname;
    if (publicHost !== appHost && location.hostname === publicHost) return;
    let disposed = false;
    let lastUserId: string | null | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;

    void Promise.all([import("@/integrations/supabase/client"), import("@/lib/auth-entry")])
      .then(([{ supabase }, { clearOnboardedCache }]) => {
        if (disposed) return;
        type SessionUser = {
          id: string;
          email?: string | null;
          created_at?: string | null;
          app_metadata?: { provider?: string | null } | null;
        };
        const identifyProductUser = (user: SessionUser | null) => {
          const identity = user
            ? {
                id: user.id,
                email: user.email ?? null,
                createdAt: user.created_at ?? null,
                provider: user.app_metadata?.provider ?? null,
              }
            : null;
          void import("@/lib/posthog")
            .then(({ identifyProductUser: identify }) => identify(identity))
            .catch((error) => {
              if (!disposed) console.error("[Analytics] User identity could not load.", error);
            });
        };

        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((event, session) => {
          const sessionUserId = session?.user.id ?? null;
          identifyProductUser(session?.user ?? null);

          // Supabase invokes this callback while it is still committing the auth
          // transaction. Invalidating TanStack Router synchronously can make the
          // authenticated beforeLoad call re-enter getSession() during that
          // transaction and leave the route in a blank pending state after OAuth.
          // Session recovery on refresh also emits SIGNED_IN for the same user;
          // invalidating that handshake blanks ssr:false pages.
          const { invalidate, nextUserId } = shouldInvalidateRouterForAuthEvent(
            event,
            sessionUserId,
            lastUserId,
          );
          lastUserId = nextUserId;
          if (!invalidate) return;
          if (event === "SIGNED_OUT") clearOnboardedCache();
          if (refreshTimer) clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => {
            if (disposed) return;
            void Promise.allSettled([router.invalidate(), queryClient.invalidateQueries()]);
          }, 0);
        });
        unsubscribe = () => subscription.unsubscribe();

        return supabase.auth.getSession().then(({ data }) => {
          if (!disposed) identifyProductUser(data.session?.user ?? null);
        });
      })
      .catch((error) => {
        if (!disposed) console.error("[Auth] Session synchronization could not load.", error);
      });

    return () => {
      disposed = true;
      if (refreshTimer) clearTimeout(refreshTimer);
      unsubscribe?.();
    };
  }, [router, queryClient]);
  return null;
}

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function ProductAnalyticsSync() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  // Layout effects run before every passive effect in the tree, so the first check sees Dodo's
  // return parameters before the onboarding screen removes them from the URL. It does nothing
  // (and loads no analytics) unless this tab started a checkout. The listeners also cover the
  // page that starts checkout, which can be restored from the back/forward cache.
  useBrowserLayoutEffect(() => {
    clearCheckoutRecoveryOnReturn();
    return watchCheckoutExit();
  }, []);

  useEffect(() => {
    let disposed = false;

    // First-party cookie only (no SDK, nothing sent): remembers the very first landing
    // so signup attribution survives marketing-page entries and the OAuth redirect.
    recordFirstLanding(pathname);

    // Comparison and editorial pages do not send product analytics. Keep the
    // analytics SDK off their critical loading path entirely.
    if (!isTrackedProductPath(pathname) && !isReplayableProductPath(pathname)) return;

    void import("@/lib/posthog")
      .then(
        ({
          captureProductPageview,
          isHeatmapProductPath,
          isReplayableProductPath,
          isTrackedProductPath,
          setProductHeatmaps,
          setProductSessionRecording,
        }) => {
          if (disposed) return;
          const tracked = isTrackedProductPath(pathname);
          setProductSessionRecording(isReplayableProductPath(pathname));
          setProductHeatmaps(isHeatmapProductPath(pathname));
          if (tracked) captureProductPageview(pathname);
        },
      )
      .catch((error) => {
        if (!disposed) console.error("[Analytics] Product analytics could not load.", error);
      });

    return () => {
      disposed = true;
    };
  }, [pathname]);

  return null;
}

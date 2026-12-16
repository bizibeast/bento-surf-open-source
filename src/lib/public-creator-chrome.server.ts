import { createServerOnlyFn } from "@tanstack/react-start";
import { getRequestHost } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { hostnameFromRequestHost } from "./custom-domain";
import { publicProfilePath } from "./application-urls";
import {
  CURRENT_BILLING_CATALOG,
  FULLY_MANAGED_BILLING_CATALOG,
  planHasEntitlement,
} from "./plans";
import { getPlan, isSelfHostedEdition } from "./plan.server";
import { safeNavigationHref } from "./safe-url";
import type { PageSystem } from "./pages.functions";
import { APP_PAGE_DEFINITIONS } from "./page-systems";
import { billingAllows } from "./billing-lifecycle";

const publicCreatorColumns =
  "id, username, display_name, bio, avatar_url, cover_url, theme, accent_color, primary_font, secondary_font, header_mode, pattern, pattern_settings, is_pro, onboarded, noindex, plan_id, billing_catalog, billing_lifecycle, trial_ends_at, page_published, badge_hidden, calendar_page_enabled, calendar_page_name, social_insights_enabled, store_page_enabled, meta_title, meta_description, updated_at";

export const loadPublicCreatorChrome = createServerOnlyFn(
  async (
    userId: string,
    _requestedUsername?: string,
    activeSystem?: PageSystem,
    requestHost?: string,
  ) => {
    const hostname = hostnameFromRequestHost(requestHost ?? getRequestHost());
    const [profileResult, pagesResult, domainResult] = await Promise.all([
      supabaseAdmin.from("profiles").select(publicCreatorColumns).eq("id", userId).maybeSingle(),
      supabaseAdmin
        .from("pages")
        .select("id, name, slug, position, url, system, visibility_source, updated_at")
        .eq("user_id", userId)
        .eq("is_visible", true)
        .order("position", { ascending: true }),
      hostname
        ? supabaseAdmin
            .from("custom_domains")
            .select("hostname")
            .eq("user_id", userId)
            .eq("hostname", hostname)
            .eq("status", "active")
            .eq("ssl_status", "active")
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (profileResult.error || pagesResult.error || domainResult.error) {
      throw new Error("Unable to load public creator");
    }
    if (!profileResult.data) return null;
    const { billing_catalog, billing_lifecycle, trial_ends_at, page_published, ...creator } =
      profileResult.data;
    if (page_published === false) return null;
    const plan = await getPlan(userId, "public");
    if (!isSelfHostedEdition() && plan === "free" && !billingAllows(billing_lifecycle, "public"))
      return null;
    if (
      !isSelfHostedEdition() &&
      (billing_catalog === CURRENT_BILLING_CATALOG ||
        billing_catalog === FULLY_MANAGED_BILLING_CATALOG) &&
      (plan === "free" || !creator.onboarded)
    )
      return null;
    // Downstream public renderers must use the same verified effective plan.
    creator.plan_id = plan;
    creator.is_pro = plan !== "free";
    const available: Record<PageSystem, boolean> = {
      calendar:
        Boolean(creator.calendar_page_enabled) && planHasEntitlement(plan, "calendarBookings"),
      store: Boolean(creator.store_page_enabled) && planHasEntitlement(plan, "storeCards"),
      insights:
        Boolean(creator.social_insights_enabled) && planHasEntitlement(plan, "socialAnalytics"),
      newsletter: planHasEntitlement(plan, "emailMarketing"),
      courses: planHasEntitlement(plan, "courses"),
      priority_dm: planHasEntitlement(plan, "storeCards"),
      community:
        planHasEntitlement(plan, "communities") || planHasEntitlement(plan, "subscriptions"),
    };
    const customDomain = planHasEntitlement(plan, "customDomain")
      ? (domainResult.data?.hostname ?? null)
      : null;
    const pages = (pagesResult.data ?? []).flatMap((page) => {
      if (page.system) {
        const definition = APP_PAGE_DEFINITIONS[page.system as PageSystem];
        if (!definition) return [];
        const entitled =
          planHasEntitlement(plan, definition.entitlement) ||
          (page.system === "community" && planHasEntitlement(plan, "subscriptions"));
        if (
          !entitled ||
          (page.visibility_source !== "manual" && !available[page.system as PageSystem])
        )
          return [];
      }
      const url = page.url ? safeNavigationHref(page.url) : null;
      if (page.url && !url) return [];
      const slug = page.system
        ? APP_PAGE_DEFINITIONS[page.system as PageSystem].publicSlug
        : page.slug;
      return [
        {
          ...page,
          slug,
          url,
          href:
            url ??
            (customDomain
              ? `/${encodeURIComponent(slug)}`
              : publicProfilePath(creator.username, slug)),
        },
      ];
    });
    if (available.store && !pages.some((page) => page.system === "store")) {
      const dedicatedPage = await supabaseAdmin
        .from("pages")
        .select("id")
        .eq("user_id", userId)
        .eq("system", "store")
        .maybeSingle();
      if (dedicatedPage.error) throw new Error("Unable to load public store");
      if (!dedicatedPage.data) {
        const href = customDomain ? "/store" : publicProfilePath(creator.username, "store");
        pages.push({
          id: "store-catalog",
          name: "Store",
          slug: "store",
          position: pages.length,
          system: "store",
          visibility_source: "auto",
          url: href,
          href,
          updated_at: creator.updated_at,
        });
      }
    }
    if (activeSystem && !pages.some((page) => page.system === activeSystem)) return null;
    return { creator, pages, customDomain };
  },
);

export type PublicCreatorChrome = NonNullable<Awaited<ReturnType<typeof loadPublicCreatorChrome>>>;

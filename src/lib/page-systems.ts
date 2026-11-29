import type { EntitlementKey } from "./plans";

export const APP_PAGE_SYSTEMS = [
  "calendar",
  "store",
  "insights",
  "newsletter",
  "courses",
  "priority_dm",
  "community",
] as const;
export type AppPageSystem = (typeof APP_PAGE_SYSTEMS)[number];

export const APP_PAGE_DEFINITIONS: Record<
  AppPageSystem,
  {
    label: string;
    publicSlug: string;
    entitlement: EntitlementKey;
  }
> = {
  calendar: { label: "Calendar", publicSlug: "calendar", entitlement: "calendarBookings" },
  store: { label: "Store", publicSlug: "store", entitlement: "storeCards" },
  insights: { label: "Social stats", publicSlug: "insights", entitlement: "socialAnalytics" },
  newsletter: { label: "Newsletter", publicSlug: "newsletters", entitlement: "emailMarketing" },
  courses: { label: "E-courses", publicSlug: "courses", entitlement: "courses" },
  priority_dm: { label: "Priority DM", publicSlug: "priority-dm", entitlement: "storeCards" },
  community: { label: "Community", publicSlug: "community", entitlement: "communities" },
};

export function appPageSystemForSlug(slug: string) {
  return (
    APP_PAGE_SYSTEMS.find((system) => APP_PAGE_DEFINITIONS[system].publicSlug === slug) ??
    (slug === "newsletter" ? "newsletter" : null)
  );
}

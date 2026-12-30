import { z } from "zod";

const breakdownSchema = z.object({
  metric: z.string().max(80),
  dimensions: z.array(z.string().max(80)).max(4),
  values: z
    .array(
      z.object({
        labels: z.array(z.string().max(200)).max(4),
        value: z.number().finite().nonnegative(),
      }),
    )
    .max(45),
});

export const instagramProfileInsightsSchema = z.object({
  fetchedAt: z.string().datetime(),
  periods: z.object({
    7: z.object({
      since: z.string().datetime(),
      until: z.string().datetime(),
      breakdowns: z.array(breakdownSchema).max(60),
    }),
    30: z.object({
      since: z.string().datetime(),
      until: z.string().datetime(),
      breakdowns: z.array(breakdownSchema).max(60),
    }),
  }),
  onlineFollowers: z
    .array(
      z.object({
        hour: z.number().int().min(0).max(23),
        value: z.number().finite().nonnegative(),
      }),
    )
    .max(24),
  onlineFollowersDate: z.string().nullable(),
});

export type InstagramProfileInsights = z.infer<typeof instagramProfileInsightsSchema>;
export type InstagramInsightBreakdown = z.infer<typeof breakdownSchema>;

export function instagramGraphHost(scopes: readonly string[] = []) {
  return scopes.includes("instagram_manage_insights")
    ? "graph.facebook.com"
    : "graph.instagram.com";
}

export function hasInstagramInsights(scopes: readonly string[] = []) {
  return (
    scopes.includes("instagram_manage_insights") ||
    scopes.includes("instagram_business_manage_insights")
  );
}

export function instagramProfileInsights(value: unknown) {
  const result = instagramProfileInsightsSchema.safeParse(value);
  return result.success ? result.data : undefined;
}

export const INSTAGRAM_BREAKDOWN_LABELS: Record<string, string> = {
  views: "Views",
  reach: "Accounts reached",
  total_interactions: "Engagements",
  likes: "Likes",
  comments: "Comments",
  saves: "Saves",
  shares: "Shares",
  profile_links_taps: "Profile button taps",
  follower_demographics: "Follower demographics",
  engaged_audience_demographics: "Engaged audience demographics",
  reached_audience_demographics: "Reached audience demographics",
  media_product_type: "Content type",
  follow_type: "Follower status",
  follower_type: "Follower status",
  contact_button_type: "Profile button",
  age: "Age",
  gender: "Gender",
  country: "Country",
  city: "City",
};

import { useState } from "react";
import {
  instagramProfileInsights,
  INSTAGRAM_BREAKDOWN_LABELS,
  type InstagramInsightBreakdown,
} from "@/lib/instagram-profile-insights";
import type { SocialInsightsRange } from "@/lib/social-insights-metrics";
import { insightDate } from "@/lib/social-insights-report";
import { InsightBars, InsightChartCard, InsightDonut } from "./insights-charts";

const label = (value: string) =>
  INSTAGRAM_BREAKDOWN_LABELS[value] || value.replaceAll("_", " ").toLowerCase();
const names: Record<string, string> = {
  M: "Men",
  F: "Women",
  U: "Unspecified",
  FOLLOWER: "Followers",
  NON_FOLLOWER: "Non-followers",
  FOLLOWERS: "Followers",
  NON_FOLLOWERS: "Non-followers",
  REELS: "Reels",
  REEL: "Reels",
  FEED: "Feed",
  STORY: "Stories",
  STORIES: "Stories",
  AD: "Ads",
  ADS: "Ads",
  IMAGE: "Images",
  VIDEO: "Videos",
  CAROUSEL_ALBUM: "Carousels",
};
const countries = new Intl.DisplayNames(["en"], { type: "region" });
function rows(breakdown?: InstagramInsightBreakdown) {
  return (breakdown?.values || []).map((row) => ({
    label: row.labels
      .map((value) =>
        breakdown?.dimensions.includes("country") && /^[A-Z]{2}$/.test(value)
          ? countries.of(value) || value
          : names[value] || value.replaceAll("_", " "),
      )
      .join(" / "),
    value: row.value,
  }));
}
const sortedRows = (breakdown?: InstagramInsightBreakdown) =>
  rows(breakdown).sort((a, b) => b.value - a.value);
const key = (breakdown: InstagramInsightBreakdown) =>
  `${breakdown.metric}:${breakdown.dimensions.join(":")}`;
const choiceClass = (active: boolean) =>
  `rounded-lg px-3 py-2 text-xs font-semibold ${active ? "bg-white text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`;

export function InstagramProfileBreakdowns({
  cached,
  range,
}: {
  cached: unknown;
  range: SocialInsightsRange;
}) {
  const [contentMetric, setContentMetric] = useState("views");
  const [audience, setAudience] = useState("follower_demographics");
  const [geography, setGeography] = useState("country");
  const insights = instagramProfileInsights(cached);
  const period = range === 7 || range === 30 ? insights?.periods[range] : undefined;
  const breakdowns = period?.breakdowns || [];
  const contentTypes = breakdowns.filter((item) => item.dimensions.includes("media_product_type"));
  const content = contentTypes.find((item) => item.metric === contentMetric) || contentTypes[0];
  const followerSplits = breakdowns.filter((item) =>
    item.dimensions.some((dimension) => ["follow_type", "follower_type"].includes(dimension)),
  );
  const audiences = [
    { id: "follower_demographics", label: "Followers" },
    { id: "engaged_audience_demographics", label: "Engaged" },
    { id: "reached_audience_demographics", label: "Reached" },
  ].filter((item) => breakdowns.some((breakdown) => breakdown.metric === item.id));
  const selectedAudience = audiences.find((item) => item.id === audience) || audiences[0];
  const demographic = (dimension: string) =>
    breakdowns.find(
      (item) => item.metric === selectedAudience?.id && item.dimensions.includes(dimension),
    );
  const age = demographic("age");
  const gender = demographic("gender");
  const geo = demographic(geography) || demographic("country") || demographic("city");
  const extras = breakdowns.filter(
    (item) =>
      !item.metric.endsWith("_demographics") &&
      !contentTypes.includes(item) &&
      !followerSplits.includes(item),
  );
  return (
    <section aria-label="Instagram audience and content" className="space-y-4">
      <div>
        <h2 className="font-ui-display text-2xl">Audience &amp; discovery</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Who sees your content, and how each format performs.
        </p>
      </div>
      {range !== 7 && range !== 30 ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-5 text-sm text-muted-foreground">
          Choose 7 or 30 days to see Meta’s profile breakdowns. Unique audiences cannot be added
          across periods.
        </p>
      ) : !breakdowns.length ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-5 text-sm text-muted-foreground">
          {insights
            ? "Meta has not provided audience breakdowns for this account and period."
            : "Audience charts will appear after the next insights refresh."}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Activity: {insightDate(period!.since)} –{" "}
            {insightDate(new Date(Date.parse(period!.until) - 1).toISOString())} (UTC).
            Demographics: Meta’s latest {range}-day window.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {content && (
              <InsightChartCard
                title="Discovery by content type"
                description={`${label(content.metric)} in this period.`}
                action={
                  contentTypes.length > 1 ? (
                    <select
                      aria-label="Content type breakdown metric"
                      className="max-w-full rounded-lg border border-border bg-white px-3 py-2 text-xs"
                      value={content.metric}
                      onChange={(event) => setContentMetric(event.target.value)}
                    >
                      {contentTypes.map((item) => (
                        <option key={key(item)} value={item.metric}>
                          {label(item.metric)}
                        </option>
                      ))}
                    </select>
                  ) : undefined
                }
              >
                <InsightBars
                  rows={sortedRows(content)}
                  label={`${label(content.metric)} by content type`}
                />
              </InsightChartCard>
            )}
            {followerSplits.map((item) => (
              <InsightChartCard
                key={key(item)}
                title={`${label(item.metric)} by follower status`}
                description="See how much of your audience is new to you."
              >
                <InsightDonut
                  rows={sortedRows(item)}
                  label={`${label(item.metric)} by follower status`}
                  centerLabel={label(item.metric)}
                />
              </InsightChartCard>
            ))}
          </div>
          {selectedAudience && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <h3 className="font-ui-sans text-base font-semibold">Know your audience</h3>
                <div
                  className="flex flex-wrap rounded-xl bg-slate-100 p-1"
                  aria-label="Audience group"
                >
                  {audiences.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selectedAudience.id === item.id}
                      onClick={() => setAudience(item.id)}
                      className={choiceClass(selectedAudience.id === item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {age && (
                  <InsightChartCard
                    title="Age groups"
                    description={`${selectedAudience.label} audience`}
                  >
                    <InsightBars
                      rows={rows(age).sort(
                        (a, b) => Number.parseInt(a.label) - Number.parseInt(b.label),
                      )}
                      label={`${selectedAudience.label} by age`}
                      limit={8}
                    />
                  </InsightChartCard>
                )}
                {gender && (
                  <InsightChartCard
                    title="Gender"
                    description={`${selectedAudience.label} audience`}
                  >
                    <InsightDonut
                      rows={sortedRows(gender)}
                      label={`${selectedAudience.label} by gender`}
                      centerLabel="Reported audience"
                    />
                  </InsightChartCard>
                )}
                {geo && (
                  <InsightChartCard
                    title="Top locations"
                    description={`${selectedAudience.label} audience · largest reported locations`}
                    className="lg:col-span-2"
                    action={
                      <div className="flex rounded-xl bg-slate-100 p-1">
                        {["country", "city"]
                          .filter((dimension) => demographic(dimension))
                          .map((dimension) => (
                            <button
                              key={dimension}
                              type="button"
                              aria-pressed={geo.dimensions.includes(dimension)}
                              onClick={() => setGeography(dimension)}
                              className={choiceClass(geo.dimensions.includes(dimension))}
                            >
                              {dimension === "country" ? "Countries" : "Cities"}
                            </button>
                          ))}
                      </div>
                    }
                  >
                    <InsightBars
                      rows={sortedRows(geo)}
                      label={`${selectedAudience.label} by location`}
                    />
                  </InsightChartCard>
                )}
              </div>
            </>
          )}
          {extras.length > 0 && (
            <div className="grid gap-4 lg:grid-cols-2">
              {extras.map((item) => (
                <InsightChartCard
                  key={key(item)}
                  title={label(item.metric)}
                  description={item.dimensions.map(label).join(" / ")}
                >
                  <InsightBars rows={sortedRows(item)} label={`${label(item.metric)} breakdown`} />
                </InsightChartCard>
              ))}
            </div>
          )}
        </>
      )}
      {insights?.onlineFollowers.length ? (
        <details className="rounded-xl border border-black/[0.07] bg-white p-5">
          <summary className="cursor-pointer text-sm font-semibold">
            Active follower hours · latest snapshot
          </summary>
          <p className="my-4 text-xs text-muted-foreground">
            Latest snapshot from Meta; this does not change with the reporting period.
            {insights.onlineFollowersDate
              ? ` Reported ${insightDate(insights.onlineFollowersDate)}.`
              : ""}
          </p>
          <InsightBars
            rows={insights.onlineFollowers.map((row) => ({
              label: `${String(row.hour).padStart(2, "0")}:00`,
              value: row.value,
            }))}
            label="Active followers by hour"
            limit={24}
          />
        </details>
      ) : null}
      <p className="text-[11px] leading-5 text-muted-foreground">
        Meta may withhold smaller audiences and return only the top 45 locations. These audiences
        may not equal your total followers. Data can lag up to 48 hours.
        {insights ? ` Last updated ${insightDate(insights.fetchedAt)}.` : ""}
      </p>
    </section>
  );
}

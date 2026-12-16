import { useState } from "react";
import { Eye, Heart, Send, UsersRound, Clock3, Play, ArrowDownRight } from "lucide-react";
import type {
  SocialAnalyticsAccount,
  SocialAnalyticsHistoryPoint,
} from "@/lib/social-analytics.functions";
import type { SocialContentInsight } from "@/lib/social-content-insights.server";
import { socialAccountActivity, socialPostMetric } from "@/lib/social-insights-dashboard";
import { instagramVideoSummary } from "@/lib/instagram-video-insights";
import {
  SOCIAL_DETAIL_METRICS,
  type SocialDetailMetric,
  type SocialDetailMetrics,
  type SocialInsightsRange,
} from "@/lib/social-insights-metrics";
import {
  contentPerformanceReport,
  insightDate,
  insightDuration,
  insightNumber,
  profileHistorySeries,
  type ContentChartMetric,
} from "@/lib/social-insights-report";
import {
  INSIGHT_COLORS,
  InsightBars,
  InsightChartCard,
  InsightDonut,
  InsightTrend,
} from "./insights-charts";

const switchClass = (active: boolean) =>
  `rounded-lg px-3 py-2 text-xs font-semibold transition ${active ? "bg-white text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`;

const contentFormatLabels: Record<SocialContentInsight["contentType"], string> = {
  video: "Videos",
  image: "Images",
  carousel: "Carousels",
  text: "Text posts",
  link: "Links",
  other: "Other",
};

export function ContentPerformanceOverview({
  accounts,
  content,
  range,
  now,
}: {
  accounts: SocialAnalyticsAccount[];
  content: SocialContentInsight[];
  range: SocialInsightsRange;
  now: Date;
}) {
  const [chosenMetric, setMetric] = useState<ContentChartMetric | null>(null);
  const report = contentPerformanceReport(accounts, content, range, now);
  const metric =
    chosenMetric ??
    (report.totals.exposure == null && report.totals.engagements != null
      ? "engagements"
      : "exposure");
  const followers = accounts.flatMap((account) =>
    account.followers == null ? [] : [account.followers],
  );
  const cards = [
    {
      key: "exposure",
      label: report.exposureLabel,
      icon: Eye,
      value: report.totals.exposure,
      color: INSIGHT_COLORS[0],
    },
    {
      key: "engagements",
      label: "Engagements",
      icon: Heart,
      value: report.totals.engagements,
      color: INSIGHT_COLORS[1],
    },
    {
      key: "posts",
      label: "Posts published",
      icon: Send,
      value: report.totals.posts,
      color: INSIGHT_COLORS[2],
    },
  ] as const;
  const title = cards.find((card) => card.key === metric)!.label;
  const formats = new Map<string, number>();
  for (const post of report.posts) {
    const label = contentFormatLabels[post.contentType];
    formats.set(label, (formats.get(label) || 0) + 1);
  }
  return (
    <section aria-label="Content performance overview" className="space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {cards.map((card) => (
          <button
            type="button"
            key={card.key}
            aria-pressed={metric === card.key}
            onClick={() => setMetric(card.key)}
            className={`min-w-0 rounded-2xl border bg-white p-4 text-left transition sm:p-5 ${metric === card.key ? "border-blue-400 ring-2 ring-blue-100" : "border-black/[0.07] hover:border-blue-200"}`}
          >
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <card.icon className="size-4 shrink-0" style={{ color: card.color }} />
              {card.label}
            </div>
            <p
              className="mt-3 text-3xl font-semibold tracking-tight tabular-nums"
              title={card.value?.toLocaleString()}
            >
              {insightNumber(card.value)}
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {card.key === "posts" ? "Published in this period" : "From posts in this period"}
            </p>
          </button>
        ))}
        <div className="min-w-0 rounded-2xl border border-black/[0.07] bg-white p-4 sm:p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <UsersRound className="size-4 text-amber-500" />
            Current followers
          </div>
          <p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">
            {insightNumber(followers.length ? followers.reduce((a, b) => a + b, 0) : null)}
          </p>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Latest total · not a period total
          </p>
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
        <InsightChartCard
          title="Content performance"
          description={
            metric === "posts"
              ? "Posts published on each date."
              : `Lifetime ${title.toLowerCase()} of posts, grouped by publish date.`
          }
          action={
            <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
              {range === "all"
                ? "All imported posts"
                : `Last ${range === 366 ? "year" : `${range} days`}`}
            </span>
          }
        >
          <InsightTrend
            label={title}
            color={cards.find((card) => card.key === metric)!.color}
            points={report.points.map((point) => ({ date: point.date, value: point[metric] }))}
          />
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            {report.posts.length} posts in this period.
            {report.bucketDays > 1 ? ` Grouped into ${report.bucketDays}-day intervals.` : ""}{" "}
            {metric === "exposure" && report.exposureCoverage < report.posts.length
              ? `${report.exposureCoverage} have reported ${title.toLowerCase()}.`
              : ""}{" "}
            {metric === "engagements" && report.engagementCoverage < report.posts.length
              ? `${report.engagementCoverage} have reported engagements.`
              : ""}
          </p>
        </InsightChartCard>
        <InsightChartCard title="Your content mix" description="Formats published in this period.">
          <InsightDonut
            rows={[...formats].map(([label, value]) => ({ label, value }))}
            label="Published content by format"
            centerLabel="Posts"
          />
          <div className="mt-6 rounded-xl bg-slate-50 p-4 text-xs leading-5 text-muted-foreground">
            Choose a metric above to explore its trend. These are lifetime results for the selected
            posts; profile activity below measures activity during the period.
          </div>
        </InsightChartCard>
      </div>
    </section>
  );
}

function metricRows(metrics: SocialDetailMetrics, keys: readonly SocialDetailMetric[]) {
  return keys.flatMap((key) =>
    metrics[key] == null ? [] : [{ label: SOCIAL_DETAIL_METRICS[key], value: metrics[key]! }],
  );
}

export function ProfileActivityCharts({
  accounts,
  history,
  content,
  range,
  now,
}: {
  accounts: SocialAnalyticsAccount[];
  history: SocialAnalyticsHistoryPoint[];
  content: SocialContentInsight[];
  range: SocialInsightsRange;
  now: Date;
}) {
  const activity = socialAccountActivity(accounts, history, content, range, now);
  const metrics = activity.accountMetrics;
  const interactions = metricRows(metrics, [
    "likes",
    "comments",
    "shares",
    "saves",
    "reposts",
    "quotes",
  ]);
  const actions = metricRows(metrics, [
    "profileVisits",
    "profileLinkTaps",
    "storyReplies",
    "clicks",
    "profileActivity",
  ]);
  const visibility = metricRows(metrics, ["views", "impressions", "reach", "engagedAccounts"]);
  const followers = metricRows(metrics, ["follows", "unfollows"]);
  const selected = accounts.length === 1 ? accounts[0] : undefined;
  const followerPoints = selected
    ? profileHistorySeries(history, selected.connectionId, "followers", range, now)
    : [];
  const nativeEnd =
    selected?.provider === "instagram" && range !== "all" && selected.periodMetrics?.[range]
      ? new Date(`${selected.fetchedAt.slice(0, 10)}T00:00:00Z`)
      : null;
  const nativeWindow =
    nativeEnd && range !== "all"
      ? ` Meta activity window: ${insightDate(new Date(nativeEnd.getTime() - range * 86_400_000).toISOString())} – ${insightDate(new Date(nativeEnd.getTime() - 1).toISOString())} (UTC).`
      : "";
  return (
    <section aria-label="Profile activity" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-ui-display text-2xl">Profile activity</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Activity during this period, including older posts. Reported through the latest
            available day.
            {nativeWindow}
            {accounts.length > 1
              ? " Only accounts with reported data are included; unique audiences are not added together."
              : ""}
          </p>
        </div>
        <div className="rounded-xl border border-black/[0.07] bg-white px-4 py-2">
          <p className="text-[11px] text-muted-foreground">Net follower change</p>
          <p className="text-lg font-semibold tabular-nums">
            {activity.followerChange == null
              ? "No data"
              : `${activity.followerChange > 0 ? "+" : ""}${insightNumber(activity.followerChange)}`}
          </p>
        </div>
      </div>
      {Object.keys(metrics).length === 0 && !followerPoints.length ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-5 text-sm text-muted-foreground">
          Profile activity is not available for this period. Content charts above use the posts you
          have imported.
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {visibility.length > 0 && (
            <InsightChartCard
              title="Visibility"
              description="Views count plays or displays; reach counts unique accounts."
            >
              <InsightBars rows={visibility} label="Profile visibility" />
            </InsightChartCard>
          )}
          {interactions.length > 0 && (
            <InsightChartCard
              title="How people engage"
              description={
                metrics.engagements != null
                  ? `${insightNumber(metrics.engagements)} total engagements · breakdown of reported interactions`
                  : "Reported interactions in this period."
              }
            >
              <InsightDonut
                rows={interactions}
                label="Profile engagement breakdown"
                centerLabel="Interactions"
              />
            </InsightChartCard>
          )}
          {(followers.length > 0 || followerPoints.length > 0) && (
            <InsightChartCard
              title="Audience growth"
              description={
                activity.partialFollowerHistory
                  ? "Based on the follower history available for this period."
                  : "Followers gained and lost during this period."
              }
            >
              {followers.length > 0 && (
                <InsightBars
                  rows={followers.map((row, index) => ({
                    ...row,
                    color: index === 0 ? INSIGHT_COLORS[1] : "#f59e0b",
                  }))}
                  label="Followers gained and lost"
                />
              )}
              {followerPoints.length > 0 && (
                <div className={followers.length ? "mt-5" : ""}>
                  <InsightTrend
                    points={followerPoints}
                    label="Followers"
                    height={160}
                    color={INSIGHT_COLORS[1]}
                    zeroBaseline={false}
                  />
                </div>
              )}
            </InsightChartCard>
          )}
          {actions.length > 0 && (
            <InsightChartCard
              title="Profile actions"
              description="Taps, visits and replies reported by the platform."
            >
              <InsightBars rows={actions} label="Profile actions breakdown" />
            </InsightChartCard>
          )}
        </div>
      )}
      {selected && (
        <NativeActivityTrend account={selected} history={history} range={range} now={now} />
      )}
      {Object.keys(metrics).length > 0 && (
        <details className="rounded-xl border border-black/[0.07] bg-white px-5 py-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium">All reported profile metrics</summary>
          <dl className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-4">
            {(Object.keys(metrics) as SocialDetailMetric[]).map((key) => (
              <div key={key}>
                <dt>{SOCIAL_DETAIL_METRICS[key]}</dt>
                <dd className="mt-1 font-semibold text-foreground tabular-nums">
                  {key.includes("Seconds")
                    ? insightDuration(metrics[key])
                    : metrics[key]?.toLocaleString()}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}

function NativeActivityTrend({
  account,
  history,
  range,
  now,
}: {
  account: SocialAnalyticsAccount;
  history: SocialAnalyticsHistoryPoint[];
  range: SocialInsightsRange;
  now: Date;
}) {
  const [chosen, setChosen] = useState<"views" | "reach" | "engagements">("views");
  const available = (["views", "reach", "engagements"] as const).filter((metric) =>
    history.some((point) => point.connectionId === account.connectionId && point[metric] != null),
  );
  const metric = available.includes(chosen) ? chosen : available[0];
  if (!metric) return null;
  const label = (key: typeof metric) =>
    key === "views" && ["twitter", "linkedin"].includes(account.provider)
      ? "Impressions"
      : SOCIAL_DETAIL_METRICS[key];
  return (
    <InsightChartCard
      title="Daily profile activity"
      description="Daily values reported by the platform. Gaps mean no data was provided."
      action={
        <div className="flex flex-wrap rounded-xl bg-slate-100 p-1">
          {available.map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={metric === key}
              onClick={() => setChosen(key)}
              className={switchClass(metric === key)}
            >
              {label(key)}
            </button>
          ))}
        </div>
      }
    >
      <InsightTrend
        label={`Daily ${label(metric).toLowerCase()}`}
        points={profileHistorySeries(history, account.connectionId, metric, range, now)}
      />
    </InsightChartCard>
  );
}

export function InstagramVideoPerformance({ content }: { content: SocialContentInsight[] }) {
  const [metric, setMetric] = useState<
    "averageWatchSeconds" | "skipRate" | "watchSeconds" | "views" | "engagements"
  >("averageWatchSeconds");
  const summary = instagramVideoSummary(content);
  const videos = content
    .filter((post) => post.provider === "instagram" && post.contentType === "video")
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  // Every point is one video. Do not pretend these are daily profile averages.
  const points = videos.map((post) => ({
    date: post.publishedAt,
    value: socialPostMetric(post, metric) ?? null,
    caption: post.caption || "Instagram video",
  }));
  const percent = (value: number) => `${Number(value.toFixed(1))}%`;
  const format =
    metric === "skipRate"
      ? percent
      : ["views", "engagements"].includes(metric)
        ? insightNumber
        : insightDuration;
  return (
    <section aria-label="Instagram video performance" className="space-y-4">
      <div>
        <h2 className="font-ui-display text-2xl">Instagram video performance</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Lifetime results for {summary.count} videos published in this period.{" "}
          {insightNumber(summary.views.value)} video views ·{" "}
          {insightNumber(summary.engagements.value)} video engagements.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          {
            key: "watchSeconds",
            label: "Total watch time",
            icon: Clock3,
            value: insightDuration(summary.watchSeconds.value),
          },
          {
            key: "averageWatchSeconds",
            label: "Average watch time · median Reel",
            icon: Play,
            value: insightDuration(summary.averageWatchSeconds.value),
          },
          {
            key: "skipRate",
            label: "Skip rate · median Reel",
            icon: ArrowDownRight,
            value: summary.skipRate.value == null ? "No data" : percent(summary.skipRate.value),
          },
        ].map((card) => (
          <div key={card.key} className="rounded-2xl border border-black/[0.07] bg-white p-5">
            <card.icon className="size-4 text-violet-500" />
            <p className="mt-3 text-xs text-muted-foreground">{card.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{card.value}</p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {summary[card.key as "watchSeconds" | "skipRate" | "averageWatchSeconds"].count} of{" "}
              {summary.count} videos reported
            </p>
          </div>
        ))}
      </div>
      <InsightChartCard
        title="Compare your videos"
        description="Each point is one video, ordered by publish date."
        action={
          <div
            className="flex flex-wrap rounded-xl bg-slate-100 p-1"
            aria-label="Video chart metric"
          >
            {(
              ["averageWatchSeconds", "skipRate", "watchSeconds", "views", "engagements"] as const
            ).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={metric === key}
                onClick={() => setMetric(key)}
                className={switchClass(metric === key)}
              >
                {key === "averageWatchSeconds"
                  ? "Avg. watch"
                  : key === "skipRate"
                    ? "Skip rate"
                    : key === "watchSeconds"
                      ? "Total watch"
                      : key === "views"
                        ? "Views"
                        : "Engagements"}
              </button>
            ))}
          </div>
        }
      >
        <InsightTrend
          points={points}
          label={SOCIAL_DETAIL_METRICS[metric]}
          format={format}
          color={INSIGHT_COLORS[2]}
          height={220}
        />
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Lower skip rate means fewer viewers skipped within 3 seconds. Profile summaries use
          per-Reel medians, not viewer-weighted averages. Watch time includes replays. Meta does not
          provide a retention curve.
        </p>
      </InsightChartCard>
    </section>
  );
}

export function PostMetricCharts({ metrics }: { metrics: SocialDetailMetrics }) {
  const skip = metrics.skipRate;
  const engagement = metricRows(metrics, [
    "likes",
    "comments",
    "shares",
    "saves",
    "reposts",
    "quotes",
  ]);
  return (
    <div className="space-y-5">
      {engagement.length > 0 && (
        <div>
          <h3 className="mb-4 text-sm font-semibold">Engagement breakdown</h3>
          <InsightBars rows={engagement} label="Post engagement breakdown" />
        </div>
      )}
      {skip != null && skip <= 100 && (
        <div className="rounded-xl bg-slate-50 p-4">
          <div className="mb-3 flex justify-between gap-3 text-xs">
            <span>Skipped in the first 3 seconds</span>
            <strong>{Number(skip.toFixed(2))}%</strong>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-teal-100">
            <div className="h-full bg-amber-400" style={{ width: `${skip}%` }} />
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Lower is better. This is a skip-rate indicator, not a retention curve.
          </p>
        </div>
      )}
    </div>
  );
}

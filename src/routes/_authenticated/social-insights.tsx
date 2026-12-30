import { MicroAppTabs } from "@/components/MicroAppTabs";
import {
  SocialContentSignals,
  SocialPublishingRhythm,
  SocialPostingDays,
} from "@/components/SocialContentSignals";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  Zap,
  BarChart3,
  ExternalLink,
  Heart,
  Play,
  Repeat2,
  LoaderCircle,
  Plus,
  UsersRound,
  RefreshCw,
} from "lucide-react";
import { FaLinkedinIn } from "react-icons/fa";
import {
  SiFacebook,
  SiInstagram,
  SiReddit,
  SiThreads,
  SiTiktok,
  SiX as SiXLogo,
  SiYoutube,
} from "react-icons/si";
import { toast } from "sonner";
import { AppHeader } from "@/components/AppHeader";
import { DecodedImage } from "@/components/DecodedImage";
import { MicroAppPanel } from "@/components/MicroAppPanel";
import { InsightBars, InsightChartCard } from "@/components/insights-charts";
import { InstagramProfileBreakdowns } from "@/components/instagram-profile-breakdowns";
import {
  ContentPerformanceOverview,
  ProfileActivityCharts,
  InstagramVideoPerformance,
  PostMetricCharts,
} from "@/components/social-insights-visuals";
import {
  contentFormatReport,
  contentPerformanceReport,
  insightRangeLabel,
} from "@/lib/social-insights-report";
import { UpgradeDialog } from "@/components/UpgradeDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  analyticsPostReferenceSchema,
  type AnalyticsHandoff,
  type AnalyticsPostReference,
} from "@/lib/content-discover-post-context";
import { saveAnalyticsPostToResearch } from "@/lib/content-analytics-handoff.functions";
import { publicDiscoverEvidenceUrl } from "@/lib/content-discover-identity";
import {
  Tooltip as HoverTooltip,
  TooltipContent as HoverTooltipContent,
  TooltipProvider as HoverTooltipProvider,
  TooltipTrigger as HoverTooltipTrigger,
} from "@/components/ui/tooltip";
import { micro } from "@/lib/micro-app-ui";
import { safeMediaUrl } from "@/lib/safe-url";
import {
  getSocialAnalytics,
  getSocialInsightMedia,
  getTikTokInsightCovers,
  refreshSocialAnalytics,
  setPublicSocialInsightsPeriod,
  SOCIAL_INSIGHTS_DISPLAY_PERIODS,
  socialInsightsDisplayPeriodLabel,
  type SocialAnalyticsAccount,
  type SocialAnalyticsHistoryPoint,
  type SocialInsightsDisplayPeriodDays,
} from "@/lib/social-analytics.functions";
import type { SocialContentInsight } from "@/lib/social-content-insights.server";
import {
  bestSocialContent,
  type BestContentMetric,
  dailySocialPerformance,
  selectedSocialAnalyticsAccount,
  socialContentExposureMetric,
  socialPostMetric,
  socialProviderEmptyStateMessage,
} from "@/lib/social-insights-dashboard";
import {
  SOCIAL_DETAIL_METRICS,
  SOCIAL_INSIGHTS_RANGES,
  type SocialDetailMetric,
  type SocialDetailMetrics,
  type SocialInsightsRange,
} from "@/lib/social-insights-metrics";
import { SOCIAL_PROVIDER_DEFINITIONS, type SocialProvider } from "@/lib/social-scheduler";

export const Route = createFileRoute("/_authenticated/social-insights")({
  head: () => ({ meta: [{ title: "Social insights | bento.surf" }] }),
  loader: ({ context }) => {
    context.queryClient.prefetchQuery({
      queryKey: ["social-analytics"],
      queryFn: () => getSocialAnalytics(),
    });
  },
  component: SocialInsightsPage,
});

const PROVIDER_ICONS: Record<SocialProvider, ComponentType<{ className?: string }>> = {
  instagram: SiInstagram,
  facebook: SiFacebook,
  threads: SiThreads,
  tiktok: SiTiktok,
  linkedin: FaLinkedinIn,
  twitter: SiXLogo,
  youtube: SiYoutube,
  reddit: SiReddit,
};

function SocialInsightsPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>("all");
  const analytics = useQuery({
    queryKey: ["social-analytics"],
    queryFn: () => getSocialAnalytics(),
    staleTime: 5 * 60_000,
    retry: 1,
    refetchInterval: (query) =>
      query.state.data?.accounts?.some((account: SocialAnalyticsAccount) => account.refreshing)
        ? 15_000
        : query.state.data?.locked
          ? false
          : 60_000,
  });
  const refresh = useMutation({
    mutationFn: () => refreshSocialAnalytics(),
    onSuccess: (result) => {
      queryClient.setQueryData(["social-analytics"], { locked: false, ...result });
      if (result.refreshOutcome === "started") toast.success("Social insights refresh started");
      else if (result.refreshOutcome === "in_progress")
        toast.info("Insights are already refreshing");
      else if (result.refreshOutcome === "paused") toast.info("X analytics refresh is paused");
      else if (result.refreshOutcome === "no_accounts")
        toast.info("Connect an account to refresh insights");
      else
        toast.info("Insights were refreshed recently. Manual refresh is available once an hour.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Social insights could not refresh"),
  });
  const displayPeriod = useMutation({
    mutationFn: (days: SocialInsightsDisplayPeriodDays) =>
      setPublicSocialInsightsPeriod({ data: { days } }),
    onSuccess: (result) => {
      queryClient.setQueryData<Awaited<ReturnType<typeof getSocialAnalytics>>>(
        ["social-analytics"],
        (current) =>
          current ? { ...current, displayPeriodDays: result.displayPeriodDays } : current,
      );
      toast.success("Visitor insights period updated");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Insights period could not update"),
  });
  const saveResearch = useMutation({
    mutationFn: (data: AnalyticsPostReference) => saveAnalyticsPostToResearch({ data }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["content-discover"] });
      toast.success("Post saved to Discover.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The post could not be saved."),
  });

  return (
    <main className={`relative overflow-x-clip ${micro.shell}`}>
      <AppHeader
        title="Social insights"
        actions={
          <Link
            to="/settings"
            search={{ section: "integrations", integration: "social" }}
            className={micro.btnPrimaryCompact}
          >
            <Plus className="size-4" />
            <span className="hidden sm:inline">Connect account</span>
          </Link>
        }
      />

      <div className={micro.main}>
        {analytics.isLoading ? (
          <div className="flex min-h-[55vh] items-center justify-center">
            <LoaderCircle className="size-8 animate-spin text-primary" />
          </div>
        ) : !analytics.data ? (
          <MicroAppPanel>
            <p className="text-sm text-rose-700">Social insights could not load.</p>
            <button
              type="button"
              onClick={() => void analytics.refetch()}
              className={`${micro.btnSoft} mt-4`}
            >
              Try again
            </button>
          </MicroAppPanel>
        ) : analytics.data.locked ? (
          <MicroAppPanel className="flex min-h-72 flex-col items-center justify-center text-center">
            <BarChart3 className="size-8 text-primary" />
            <h2 className="mt-4 font-ui-display text-2xl">Understand every social audience</h2>
            <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
              Upgrade to see official audience totals and account-by-account social insights.
            </p>
            <div className="mt-5">
              <UpgradeDialog feature="socialAnalytics" />
            </div>
          </MicroAppPanel>
        ) : (
          <InsightsDashboard
            accounts={analytics.data.accounts}
            history={analytics.data.history || []}
            content={analytics.data.content || []}
            selectedId={selectedId}
            onSelect={setSelectedId}
            displayPeriodDays={analytics.data.displayPeriodDays}
            savingDisplayPeriod={displayPeriod.isPending}
            onDisplayPeriodChange={(days) => displayPeriod.mutate(days)}
            refreshing={refresh.isPending}
            onRefresh={() => refresh.mutate()}
            onSaveResearch={saveResearch.mutate}
            savingResearch={saveResearch.isPending}
          />
        )}
      </div>
    </main>
  );
}

function HistoricalImporting({ account }: { account: SocialAnalyticsAccount }) {
  const platform = SOCIAL_PROVIDER_DEFINITIONS[account.provider].name;
  return (
    <MicroAppPanel className="flex min-h-72 flex-col items-center justify-center text-center">
      <span className="flex size-14 items-center justify-center rounded-xl bg-[#eef5ff] text-primary">
        <LoaderCircle className="size-7 animate-spin" />
      </span>
      <h2 className="mt-5 font-ui-display text-2xl">We’re importing your data</h2>
      <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
        Historical charts and content for {platform} @{account.handle} will appear as each batch
        finishes.
      </p>
      <p className="mt-5 rounded-lg border border-[#3478f6]/20 bg-[#eef5ff] px-3 py-2 text-xs text-[#285fbf]">
        You can leave this page. The import continues safely in the background.
      </p>
    </MicroAppPanel>
  );
}

export function InsightsDashboard({
  accounts,
  history,
  content,
  selectedId,
  onSelect,
  displayPeriodDays,
  savingDisplayPeriod,
  onDisplayPeriodChange,
  refreshing = false,
  onRefresh,
  onSaveResearch,
  savingResearch,
}: {
  accounts: SocialAnalyticsAccount[];
  history: SocialAnalyticsHistoryPoint[];
  content: SocialContentInsight[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSaveResearch?: (post: AnalyticsPostReference) => void;
  savingResearch?: boolean;
  displayPeriodDays: SocialInsightsDisplayPeriodDays;
  savingDisplayPeriod: boolean;
  onDisplayPeriodChange: (days: SocialInsightsDisplayPeriodDays) => void;
}) {
  const [range, setRange] = useState<SocialInsightsRange>(30);
  const selected = selectedSocialAnalyticsAccount(accounts, selectedId, content);
  const now = new Date();
  if (!selected) {
    return (
      <div>
        <MicroAppPanel className="flex min-h-72 flex-col items-center justify-center text-center">
          <UsersRound className="size-8 text-primary" />
          <h2 className="mt-4 font-ui-display text-2xl">Connect your first social account</h2>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            Your charts and content insights will appear after the first refresh.
          </p>
          <Link
            to="/settings"
            search={{ section: "integrations", integration: "social" }}
            className={`${micro.btnPrimary} mt-5`}
          >
            <Plus className="size-4" /> Connect account
          </Link>
        </MicroAppPanel>
        <SocialContentSignals content={[]} />
      </div>
    );
  }
  const all = selectedId === "all";
  const scopedAccounts = all ? accounts : [selected];
  const report = contentPerformanceReport(scopedAccounts, content, range, now);
  const periodContent = report.posts;
  const initialImport = scopedAccounts.some((account) => account.initialImportActive);
  return (
    <div className="space-y-7">
      <section className="space-y-4" aria-label="Reporting controls">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div>
            <p className={micro.eyebrow}>Your social performance</p>
            <h2 className="mt-1 font-ui-display text-3xl tracking-tight">
              {all ? "The bigger picture" : `@${selected.handle} at a glance`}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {all
                ? `${accounts.length} connected ${accounts.length === 1 ? "account" : "accounts"}`
                : SOCIAL_PROVIDER_DEFINITIONS[selected.provider].name}{" "}
              · {insightRangeLabel(range, now)}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-40 flex-1 text-[11px] font-medium text-muted-foreground sm:flex-none">
              Reporting period
              <select
                className={`${micro.input} mt-1 !bg-white sm:!w-44`}
                aria-label="Insights reporting period"
                value={range}
                onChange={(event) => {
                  const value = event.target.value;
                  setRange(value === "all" ? value : (Number(value) as SocialInsightsRange));
                }}
              >
                {SOCIAL_INSIGHTS_RANGES.map((days) => (
                  <option key={days} value={days}>
                    {days === "all"
                      ? "All imported history"
                      : days === 366
                        ? "Last year"
                        : `Last ${days} days`}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing || accounts.some((account) => account.refreshing)}
              aria-label="Refresh insights"
              className={`${micro.btnOutline} h-[42px]`}
            >
              <RefreshCw
                className={`size-4 ${refreshing || accounts.some((account) => account.refreshing) ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>
        <MicroAppTabs
          ariaLabel="Social media view"
          value={all ? "all" : selected.connectionId}
          onChange={onSelect}
          tabs={[
            { id: "all", label: "All social media", icon: BarChart3 },
            ...accounts.map((account) => ({
              id: account.connectionId,
              label: `${SOCIAL_PROVIDER_DEFINITIONS[account.provider].name} · @${account.handle}`,
              icon: PROVIDER_ICONS[account.provider],
            })),
          ]}
        />
        <InsightsFreshness accounts={scopedAccounts} refreshing={refreshing} />
      </section>
      {scopedAccounts
        .filter((account) => account.status === "error" && account.note)
        .map((account) => (
          <p
            key={account.connectionId}
            className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
            role="alert"
          >
            @{account.handle}: {account.note}
          </p>
        ))}
      {!all && selected.provider === "linkedin" ? (
        <LinkedInAnalyticsComingSoon account={selected} />
      ) : (
        <>
          {initialImport && periodContent.length === 0 && (
            <HistoricalImporting
              account={scopedAccounts.find((account) => account.initialImportActive)!}
            />
          )}
          <ContentPerformanceOverview
            accounts={scopedAccounts}
            content={content}
            range={range}
            now={now}
          />
          <SocialContentSignals content={periodContent} accounts={scopedAccounts} now={now} />
          <SocialPostingDays content={periodContent} accounts={scopedAccounts} now={now} />
          <SocialPublishingRhythm
            content={content.filter((post) =>
              scopedAccounts.some((account) => account.connectionId === post.connectionId),
            )}
            now={now}
          />
          <ProfileActivityCharts
            accounts={scopedAccounts}
            history={history}
            content={periodContent}
            range={range}
            now={now}
          />
          {!all && selected.provider === "instagram" && (
            <InstagramProfileBreakdowns cached={selected.periodMetrics?.breakdowns} range={range} />
          )}
          {scopedAccounts.some((account) => account.provider === "instagram") && (
            <InstagramVideoPerformance content={periodContent} />
          )}
          <ContentPerformancePanel content={periodContent} provider={selected.provider} />
          {scopedAccounts.some((account) => account.archivePending) && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
              <RefreshCw className="size-3.5" />
              Older posts are imported in batches with each refresh.
            </p>
          )}
          <BestContentPanel
            key={`${all ? "all" : selected.connectionId}:${range}`}
            content={periodContent}
            provider={selected.provider}
            onSaveResearch={onSaveResearch}
            savingResearch={savingResearch}
          />
          <details className="rounded-2xl border border-black/[0.07] bg-white p-4">
            <summary className="cursor-pointer text-sm font-semibold">Publishing calendar</summary>
            <div className="mt-4">
              <ActivityHeatmap content={periodContent} range={range} />
            </div>
          </details>
        </>
      )}
      <details className="rounded-2xl border border-black/[0.07] bg-white p-5">
        <summary className="cursor-pointer text-sm font-semibold">Public profile settings</summary>
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-lg text-xs leading-5 text-muted-foreground">
            Choose the period shown to visitors on your public page. This setting does not change
            the private report above.
          </p>
          <label className="text-xs font-medium text-muted-foreground">
            Public page period
            <select
              aria-label="Public page insights period"
              value={displayPeriodDays}
              disabled={savingDisplayPeriod}
              onChange={(event) =>
                onDisplayPeriodChange(Number(event.target.value) as SocialInsightsDisplayPeriodDays)
              }
              className={`${micro.input} mt-1 sm:!w-44`}
            >
              {SOCIAL_INSIGHTS_DISPLAY_PERIODS.map((days) => (
                <option key={days} value={days}>
                  {socialInsightsDisplayPeriodLabel(days)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </details>
    </div>
  );
}

function LinkedInAnalyticsComingSoon({ account }: { account: SocialAnalyticsAccount }) {
  return (
    <MicroAppPanel className="flex min-h-72 flex-col items-center justify-center text-center">
      <span className="flex size-14 items-center justify-center rounded-xl bg-[#eef5ff] text-[#0a66c2]">
        <FaLinkedinIn className="size-7" />
      </span>
      <h2 className="mt-5 font-ui-display text-2xl">LinkedIn analytics coming soon</h2>
      <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
        @{account.handle} stays connected for publishing. Analytics will appear here after LinkedIn
        approves Bento’s member analytics access.
      </p>
    </MicroAppPanel>
  );
}

function InsightsFreshness({
  accounts,
  refreshing = false,
}: {
  accounts: SocialAnalyticsAccount[];
  refreshing?: boolean;
}) {
  const allAccounts = accounts.length > 1;
  const inProgress = refreshing || accounts.some((account) => account.refreshing);
  const paused = accounts.some((account) => account.refreshPaused);
  const failed = accounts.some((account) => !account.refreshPaused && account.status === "error");
  const lastUpdated = accounts
    .map((account) => account.lastUpdatedAt || account.fetchedAt)
    .filter((value) => Number.isFinite(Date.parse(value)) && Date.parse(value) > 0)
    .sort((left, right) => Date.parse(left) - Date.parse(right))[0];
  const overdue = accounts.some((account) => {
    if (account.refreshing || account.refreshPaused) return false;
    const updated = Date.parse(account.lastUpdatedAt || account.fetchedAt);
    const due = Date.parse(account.nextRefreshAt || "");
    // Daily refreshes run on the five-minute maintenance tick. Respect the
    // actual schedule (including local timezone/DST), with one tick of grace.
    return Number.isFinite(due)
      ? Date.now() > due + 5 * 60_000
      : Number.isFinite(updated) && Date.now() - updated > 24 * 60 * 60_000;
  });
  const nextRefresh = accounts
    .filter((account) => !account.refreshPaused && !account.refreshing)
    .flatMap((account) => (account.nextRefreshAt ? [account.nextRefreshAt] : []))
    .filter((value) => Number.isFinite(Date.parse(value)))
    .sort((left, right) => Date.parse(left) - Date.parse(right))[0];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      <p
        role="status"
        className={`font-semibold ${!inProgress && (failed || overdue) ? "text-rose-700" : "text-foreground"}`}
      >
        {inProgress
          ? "Refreshing insights…"
          : failed
            ? "Refresh failed"
            : overdue
              ? "Refresh overdue"
              : paused
                ? "X refresh paused"
                : "Updated every 24 hours"}
      </p>
      {lastUpdated && (
        <p className="mt-0.5">
          {allAccounts ? "Oldest update" : "Last updated"} {formatDateTime(lastUpdated)}
        </p>
      )}
      {!inProgress && nextRefresh && (
        <p className="mt-0.5">Next refresh {formatDateTime(nextRefresh)}</p>
      )}
    </div>
  );
}

export function ActivityHeatmap({
  account,
  content,
  now = new Date(),
  range = 366,
}: {
  range?: SocialInsightsRange;
  account?: SocialAnalyticsAccount;
  content: SocialContentInsight[];
  now?: Date;
}) {
  const calendarDays =
    range === "all"
      ? Math.max(
          1,
          ...content.map((post) => {
            const published = Date.parse(post.publishedAt);
            return Number.isFinite(published)
              ? Math.floor(now.getTime() / 86_400_000) - Math.floor(published / 86_400_000) + 1
              : 1;
          }),
        )
      : range;
  const days = dailySocialPerformance(content, calendarDays, now);
  const total = days.reduce((sum, day) => sum + day.posts, 0);
  const max = Math.max(...days.map((day) => day.posts), 1);
  const leading = new Date(days[0].date).getUTCDay();
  const cells: Array<(typeof days)[number] | null> = [
    ...Array.from({ length: leading }, () => null),
    ...days,
  ];
  return (
    <MicroAppPanel>
      <p className={micro.eyebrowMuted}>
        {account
          ? `${SOCIAL_PROVIDER_DEFINITIONS[account.provider].name} · @${account.handle}`
          : "All social media"}{" "}
        activity
      </p>
      <div className="mt-2 flex items-end gap-2">
        <h2 className="font-ui-display text-4xl">
          {compactMetric(total)} {total === 1 ? "post" : "posts"}
        </h2>
        <span className="pb-1 text-sm text-muted-foreground">
          {range === "all"
            ? "all imported history"
            : range === 366
              ? "past year"
              : `past ${range} days`}
        </span>
      </div>
      {total > 0 ? (
        <div className="mt-6 overflow-x-auto pb-2">
          <HoverTooltipProvider delayDuration={80}>
            <div className="grid w-max grid-flow-col grid-rows-7 gap-1.5">
              {cells.map((day, index) => {
                if (!day) return <span key={`empty-${index}`} className="size-3.5" />;
                const level = day.posts ? Math.max(1, Math.ceil((day.posts / max) * 4)) : 0;
                const platforms = [...new Set(day.items.map((item) => item.provider))];
                const label = `${shortDate(day.date)}, ${day.posts} ${day.posts === 1 ? "post" : "posts"}${platforms.length ? ` across ${platforms.map((provider) => SOCIAL_PROVIDER_DEFINITIONS[provider].name).join(" and ")}` : ""}`;
                const cellClass = `size-3.5 rounded-[4px] ${
                  level === 4
                    ? "bg-[#3478f6]"
                    : level === 3
                      ? "bg-[#6da0fa]"
                      : level === 2
                        ? "bg-[#a8c7fc]"
                        : level === 1
                          ? "bg-[#d7e6fe]"
                          : "bg-[#f3f5f9]"
                }`;
                if (!day.items.length)
                  return <span key={day.date} aria-hidden="true" className={cellClass} />;
                const cell = (
                  <button
                    type="button"
                    aria-label={label}
                    className={`${cellClass} outline-none transition hover:scale-125 focus-visible:scale-125 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2`}
                  />
                );
                return (
                  <HoverTooltip key={day.date}>
                    <HoverTooltipTrigger asChild>{cell}</HoverTooltipTrigger>
                    <HoverTooltipContent
                      side="top"
                      sideOffset={10}
                      className="w-80 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl"
                    >
                      <p className="font-ui-display text-base">{shortDate(day.date)}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {day.posts} {day.posts === 1 ? "post" : "posts"} across {platforms.length}{" "}
                        {platforms.length === 1 ? "platform" : "platforms"}
                      </p>
                      <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
                        {day.items.map((post) => {
                          const PlatformIcon = PROVIDER_ICONS[post.provider];
                          const platform = SOCIAL_PROVIDER_DEFINITIONS[post.provider];
                          return (
                            <div
                              key={`${post.connectionId}:${post.remotePostId}`}
                              aria-label={`${platform.name} post`}
                              className="flex items-start gap-2.5 rounded-lg bg-muted/70 p-2.5"
                            >
                              <span
                                className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-background"
                                style={{ color: platform.color }}
                              >
                                <PlatformIcon className="size-3.5" />
                              </span>
                              <span className="min-w-0">
                                <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  {platform.name}
                                </span>
                                <span className="mt-0.5 block line-clamp-2 text-xs leading-5">
                                  {post.caption?.trim() || `${post.contentType} post`}
                                </span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </HoverTooltipContent>
                  </HoverTooltip>
                );
              })}
            </div>
          </HoverTooltipProvider>
          <div className="mt-3 flex items-center justify-end gap-1.5 text-[10px] text-muted-foreground">
            Less <span className="size-3 rounded-[3px] bg-[#f3f5f9]" />
            <span className="size-3 rounded-[3px] bg-[#d7e6fe]" />
            <span className="size-3 rounded-[3px] bg-[#a8c7fc]" />
            <span className="size-3 rounded-[3px] bg-[#6da0fa]" />
            <span className="size-3 rounded-[3px] bg-[#3478f6]" /> More
          </div>
        </div>
      ) : account ? (
        <ProviderDataEmpty provider={account.provider} />
      ) : (
        <p className="mt-5 text-sm text-muted-foreground">
          No imported posts in this period. Refresh to import available content.
        </p>
      )}
    </MicroAppPanel>
  );
}

function ContentPerformancePanel({
  content,
  provider,
}: {
  content: SocialContentInsight[];
  provider: SocialProvider;
}) {
  const performance = contentFormatReport(content);
  const usesViews = content.some((post) => post.views != null);
  const usesImpressions = content.some((post) => post.views == null && post.impressions != null);
  const label =
    usesViews && usesImpressions
      ? "views / impressions"
      : usesImpressions
        ? "impressions"
        : "views";
  const names: Record<string, string> = {
    video: "Videos",
    image: "Images",
    carousel: "Carousels",
    text: "Text posts",
    link: "Links",
  };
  return (
    <section className="space-y-4">
      <h2 className="font-ui-display text-2xl">What performs best</h2>
      {performance.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <InsightChartCard
            title={`Average ${label} by format`}
            description="Compare formats using posts with reported metrics."
          >
            <InsightBars
              label="Average performance by content type"
              rows={performance.flatMap((item) =>
                item.averageExposure == null
                  ? []
                  : [
                      {
                        label: `${names[item.type] || item.type} · ${item.reported} posts reported`,
                        value: item.averageExposure,
                      },
                    ],
              )}
            />
          </InsightChartCard>
          <InsightChartCard
            title="Engagement rate by format"
            description={`Engagements ÷ ${label}, using posts that report both.`}
          >
            <InsightBars
              label="Engagement rate by content type"
              format={(value) => `${value.toFixed(1)}%`}
              rows={performance.flatMap((item) =>
                item.engagementRate == null
                  ? []
                  : [{ label: names[item.type] || item.type, value: item.engagementRate }],
              )}
            />
          </InsightChartCard>
        </div>
      ) : (
        <MicroAppPanel>
          <ProviderDataEmpty provider={provider} period />
        </MicroAppPanel>
      )}
    </section>
  );
}

function formatDetailMetric(key: SocialDetailMetric, value: number) {
  if (key === "skipRate" || key === "averageViewedPercent") return `${Number(value.toFixed(2))}%`;
  if (["averageWatchSeconds", "watchSeconds", "durationSeconds"].includes(key))
    return value < 60 ? `${Number(value.toFixed(1))}s` : `${compactMetric(value / 60)} min`;
  return compactMetric(value);
}

function MetricTiles({
  metrics,
  provider,
}: {
  metrics: SocialDetailMetrics;
  provider?: SocialProvider;
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {(Object.keys(SOCIAL_DETAIL_METRICS) as SocialDetailMetric[]).map((key) => {
        const value = metrics[key];
        if (value === undefined) return null;
        const label =
          key === "comments" && (provider === "threads" || provider === "twitter")
            ? "Replies"
            : key === "saves" && provider === "twitter"
              ? "Bookmarks"
              : SOCIAL_DETAIL_METRICS[key];
        return (
          <div key={key} className="rounded-lg border border-border bg-muted/30 p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums" title={String(value)}>
              {formatDetailMetric(key, value)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function InsightThumbnail({ item, cover }: { item: SocialContentInsight; cover?: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const primary = safeMediaUrl(cover || item.thumbnailUrl);
  const alternate =
    item.provider === "youtube" && /^[\w-]{11}$/.test(item.remotePostId)
      ? `https://i.ytimg.com/vi/${item.remotePostId}/hqdefault.jpg`
      : null;
  const src = [primary, alternate].find((url) => url && !failed.includes(url));
  const platform = SOCIAL_PROVIDER_DEFINITIONS[item.provider].name;
  const Icon = PROVIDER_ICONS[item.provider];
  if (!src) {
    return (
      <div className="mt-3 flex aspect-video flex-col items-center justify-center gap-2 rounded-lg bg-muted text-xs font-medium text-muted-foreground">
        {item.contentType === "video" ? <Play className="size-5" /> : <Icon className="size-5" />}
        <span className="sr-only">
          {platform} {item.contentType === "video" ? "video" : "post"}
        </span>
      </div>
    );
  }
  return (
    <DecodedImage
      src={src}
      alt={`${item.contentType} post thumbnail`}
      loading="lazy"
      className="mt-3 block h-auto w-full rounded-lg bg-muted object-contain"
      onError={() => setFailed((current) => [...current, src])}
    />
  );
}

function PostInsightsDialog({
  item,
  cover,
  onClose,
}: {
  item: SocialContentInsight | null;
  cover?: string;
  onClose: () => void;
}) {
  const [play, setPlay] = useState(false);
  const [media, setMedia] = useState<{ image: string | null; video: string | null } | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const platform = item && SOCIAL_PROVIDER_DEFINITIONS[item.provider].name;
  const id = item?.remotePostId || "";
  const embed =
    item?.provider === "youtube" && /^[\w-]{11}$/.test(id)
      ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`
      : item?.provider === "tiktok" && /^\d{1,30}$/.test(id)
        ? `https://www.tiktok.com/player/v1/${id}?autoplay=1`
        : null;
  const connectionId = item?.connectionId;
  const contentType = item?.contentType;
  useEffect(() => {
    if (
      !connectionId ||
      !id ||
      embed ||
      contentType === "text" ||
      !/^[a-f\d-]{36}$/i.test(connectionId)
    )
      return;
    let active = true;
    void getSocialInsightMedia({ data: { connectionId, postId: id } })
      .then((sources) => {
        if (!active) return;
        setMedia({
          image: safeMediaUrl(sources.find((source) => source.type !== "video")?.url),
          video: safeMediaUrl(sources.find((source) => source.type === "video")?.url),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [connectionId, contentType, embed, id]);
  const metrics: SocialDetailMetrics = {};
  if (item) {
    for (const key of Object.keys(SOCIAL_DETAIL_METRICS) as SocialDetailMetric[]) {
      const value = socialPostMetric(item, key);
      if (value !== undefined) metrics[key] = value;
    }
  }
  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) {
          setPlay(false);
          setMedia(null);
          setVideoFailed(false);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {item && (
          <>
            <DialogHeader>
              <DialogTitle>
                {item.contentType === "video" ? "Video insights" : "Post insights"}
              </DialogTitle>
              <DialogDescription>
                {platform} · Published {formatDateTime(item.publishedAt)} · Lifetime metrics
              </DialogDescription>
            </DialogHeader>
            {play && embed ? (
              <iframe
                className="aspect-video w-full rounded-lg"
                src={embed}
                title={`${platform} video`}
                allow="autoplay; fullscreen"
                allowFullScreen
              />
            ) : play && media?.video && !videoFailed ? (
              <video
                src={media.video}
                poster={safeMediaUrl(cover || item.thumbnailUrl) || undefined}
                className="max-h-[50dvh] w-full rounded-lg bg-black"
                controls
                autoPlay
                playsInline
                aria-label={`${platform} video`}
                onError={() => {
                  setVideoFailed(true);
                  setPlay(false);
                }}
              />
            ) : (
              item.contentType !== "text" &&
              (embed || (media?.video && !videoFailed) ? (
                <button
                  type="button"
                  className="relative w-full"
                  aria-label="Play video"
                  onClick={() => setPlay(true)}
                >
                  <InsightThumbnail
                    item={item}
                    cover={cover || item.thumbnailUrl || media?.image || undefined}
                  />
                  <span className="absolute inset-0 grid place-items-center">
                    <Play className="size-10 rounded-full bg-foreground/85 p-2.5 text-background" />
                  </span>
                </button>
              ) : (
                <InsightThumbnail
                  item={item}
                  cover={cover || item.thumbnailUrl || media?.image || undefined}
                />
              ))
            )}
            {item.caption && (
              <p className="whitespace-pre-line break-words text-sm">{item.caption}</p>
            )}
            {Object.keys(metrics).length > 0 && <PostMetricCharts metrics={metrics} />}
            {Object.keys(metrics).length ? (
              <MetricTiles metrics={metrics} provider={item.provider} />
            ) : (
              <p className="text-sm text-muted-foreground">
                This platform has yet to report metrics for this post.
              </p>
            )}
            {item.provider === "instagram" && item.contentType === "video" && (
              <div className="space-y-2 text-xs text-muted-foreground">
                {(["skipRate", "averageWatchSeconds", "watchSeconds"] as const)
                  .filter((key) => metrics[key] === undefined)
                  .map((key) => (
                    <p key={key}>
                      {SOCIAL_DETAIL_METRICS[key]}: not available from Meta for this video.
                    </p>
                  ))}
                <p>
                  Retention curve: not available through the Instagram API. Skip rate measures skips
                  within the first 3 seconds. Watch time includes replays. Reach and skip rate are
                  estimates.
                </p>
                <p>
                  Instagram, Facebook, and combined view counts overlap and should not be added
                  together. Meta metrics can take up to 48 hours to update.
                </p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Last refreshed {formatDateTime(item.fetchedAt)}. Available metrics vary by platform
              and post type.
            </p>
            {safeMediaUrl(item.remotePostUrl) && (
              <a
                href={item.remotePostUrl!}
                target="_blank"
                rel="noreferrer"
                className={micro.btnSoft}
              >
                Open on {platform} <ExternalLink className="size-3.5" />
              </a>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const CONTENT_PAGE_SIZE = 12;

function BestContentPanel({
  content,
  provider,
  onSaveResearch,
  savingResearch,
}: {
  content: SocialContentInsight[];
  provider: SocialProvider;
  onSaveResearch?: (post: AnalyticsPostReference) => void;
  savingResearch?: boolean;
}) {
  const exposureMetric: BestContentMetric = socialContentExposureMetric(content);
  const [chosenMetric, setChosenMetric] = useState<BestContentMetric>(exposureMetric);
  const [page, setPage] = useState(0);
  const [selectedPost, setSelectedPost] = useState<string | null>(null);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const options = useMemo(
    () =>
      (
        [
          exposureMetric,
          "views",
          "impressions",
          "reach",
          "engagements",
          "likes",
          "comments",
          "shares",
          "saves",
          "reposts",
          "quotes",
          "follows",
          "watchSeconds",
          "averageWatchSeconds",
          "skipRate",
        ] as BestContentMetric[]
      ).filter(
        (option, index, all) =>
          all.indexOf(option) === index &&
          content.some((item) => socialPostMetric(item, option) !== undefined),
      ),
    [content, exposureMetric],
  );
  const metric = options.includes(chosenMetric) ? chosenMetric : options[0] || exposureMetric;
  const ranked = useMemo(() => bestSocialContent(content, Infinity, metric), [content, metric]);
  const pageCount = Math.ceil(ranked.length / CONTENT_PAGE_SIZE);
  const activePage = Math.min(page, Math.max(0, pageCount - 1));
  const visible = useMemo(
    () => ranked.slice(activePage * CONTENT_PAGE_SIZE, (activePage + 1) * CONTENT_PAGE_SIZE),
    [ranked, activePage],
  );
  const postKey = (item: SocialContentInsight) => `${item.connectionId}:${item.remotePostId}`;
  const item = visible.find((post) => postKey(post) === selectedPost);

  useEffect(() => {
    const expired = new Map<string, string[]>();
    for (const post of visible) {
      if (
        post.provider !== "tiktok" ||
        !/^\d{1,30}$/.test(post.remotePostId) ||
        (post.thumbnailUrl && Date.now() - Date.parse(post.fetchedAt) < 5 * 60 * 60_000)
      )
        continue;
      expired.set(post.connectionId, [
        ...(expired.get(post.connectionId) || []),
        post.remotePostId,
      ]);
    }
    let active = true;
    for (const [connectionId, postIds] of expired) {
      void getTikTokInsightCovers({ data: { connectionId, postIds } })
        .then((next) => {
          if (!active) return;
          setCovers((current) => ({
            ...current,
            ...Object.fromEntries(
              Object.entries(next).map(([id, url]) => [`${connectionId}:${id}`, url]),
            ),
          }));
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [visible]);

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-ui-display text-2xl">Best-performing content</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {content.length} posts published in this period · Ranked by lifetime metrics
          </p>
        </div>
        {options.length > 1 && (
          <label className="text-xs font-medium text-muted-foreground">
            Rank by
            <select
              className="ml-2 rounded-lg border border-border bg-background px-2 py-1.5 text-foreground"
              value={metric}
              onChange={(event) => {
                setChosenMetric(event.target.value as BestContentMetric);
                setPage(0);
              }}
            >
              {options.map((option) => (
                <option key={option} value={option}>
                  {SOCIAL_DETAIL_METRICS[option]}
                  {option === "skipRate" ? " (lowest first)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {visible.length ? (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((post) => {
              const platform = SOCIAL_PROVIDER_DEFINITIONS[post.provider].name;
              const matched = socialPostMetric(post, metric);
              const Icon = PROVIDER_ICONS[post.provider];
              return (
                <article
                  key={postKey(post)}
                  className="flex flex-col overflow-hidden rounded-xl border border-border bg-white shadow-sm"
                >
                  <button
                    type="button"
                    aria-label={`View insights for ${post.caption || `${platform} ${post.contentType}`}`}
                    onClick={() => setSelectedPost(postKey(post))}
                    className="block w-full flex-1 p-4 text-left transition hover:bg-muted/40 focus-visible:outline focus-visible:outline-primary"
                  >
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Icon className="size-3.5" aria-hidden />
                      <span>
                        {platform} · {shortDate(post.publishedAt)}
                      </span>
                    </div>
                    {post.contentType !== "text" && (
                      <InsightThumbnail item={post} cover={covers[postKey(post)]} />
                    )}
                    <p className="mt-3 line-clamp-2 break-words text-sm font-medium">
                      {post.caption || `${platform} ${post.contentType}`}
                    </p>
                    {post.provider === "instagram" && post.contentType === "video" && (
                      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                        {(["skipRate", "averageWatchSeconds", "watchSeconds"] as const).map(
                          (key) => (
                            <div key={key}>
                              <dt className="text-muted-foreground">
                                {key === "skipRate"
                                  ? "Skip rate"
                                  : key === "averageWatchSeconds"
                                    ? "Avg. watch"
                                    : "Total watch"}
                              </dt>
                              <dd className="mt-1 font-semibold tabular-nums">
                                {post.detailMetrics?.[key] === undefined
                                  ? "Not available"
                                  : formatDetailMetric(key, post.detailMetrics[key])}
                              </dd>
                            </div>
                          ),
                        )}
                      </dl>
                    )}
                    <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      <span>
                        {matched === undefined ? "N/A" : formatDetailMetric(metric, matched)}{" "}
                        {SOCIAL_DETAIL_METRICS[metric].toLowerCase()}
                      </span>
                      {metric !== "likes" && post.likes !== null && (
                        <span className="flex items-center gap-1">
                          <Heart className="size-3.5" /> {compactMetric(post.likes)}
                        </span>
                      )}
                      {metric !== "reposts" && post.detailMetrics?.reposts !== undefined && (
                        <span className="flex items-center gap-1">
                          <Repeat2 className="size-3.5" />{" "}
                          {compactMetric(post.detailMetrics.reposts)}
                        </span>
                      )}
                    </div>
                  </button>
                  <AnalyticsPostActions
                    item={post}
                    onSaveResearch={onSaveResearch}
                    savingResearch={savingResearch}
                  />
                </article>
              );
            })}
          </div>
          {pageCount > 1 && (
            <div className="mt-4 flex items-center justify-center gap-4" aria-label="Content pages">
              <button
                type="button"
                className={micro.btnSoft}
                onClick={() => setPage(activePage - 1)}
                disabled={activePage === 0}
              >
                Previous
              </button>
              <span className="text-sm text-muted-foreground">
                Page {activePage + 1} of {pageCount}
              </span>
              <button
                type="button"
                className={micro.btnSoft}
                onClick={() => setPage(activePage + 1)}
                disabled={activePage + 1 === pageCount}
              >
                Next
              </button>
            </div>
          )}
        </>
      ) : (
        <MicroAppPanel className="mt-4">
          <ProviderDataEmpty provider={provider} period />
        </MicroAppPanel>
      )}
      <PostInsightsDialog
        item={item || null}
        cover={item && covers[postKey(item)]}
        onClose={() => setSelectedPost(null)}
      />
    </section>
  );
}

const analyticsPostActions: ReadonlyArray<{ label: string; intent: AnalyticsHandoff["intent"] }> = [
  { label: "Send to Benny", intent: "chat" },
  { label: "Generate stronger hooks", intent: "hooks" },
  { label: "Analyze this post", intent: "reverse-engineer" },
  { label: "Remix in my voice", intent: "replicate" },
  { label: "Create content brief", intent: "brief" },
  { label: "Create carousel", intent: "carousel" },
  { label: "Create Reel", intent: "reel" },
];

function AnalyticsPostActions({
  item,
  onSaveResearch,
  savingResearch,
}: {
  item: SocialContentInsight;
  onSaveResearch?: (post: AnalyticsPostReference) => void;
  savingResearch?: boolean;
}) {
  const reference = analyticsPostReferenceSchema.safeParse({
    connectionId: item.connectionId,
    remotePostId: item.remotePostId,
  });
  if (!reference.success) return null;
  return (
    <div className="px-4 pb-4">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium"
          >
            <Zap className="size-3.5" /> Post actions
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {onSaveResearch && (
            <DropdownMenuItem
              disabled={savingResearch}
              onSelect={() => onSaveResearch(reference.data)}
            >
              Save to research
            </DropdownMenuItem>
          )}
          {analyticsPostActions.map(({ label, intent }) => {
            const studio = intent === "carousel" || intent === "reel";
            return (
              <DropdownMenuItem key={intent} asChild>
                <Link
                  to="/content"
                  search={{
                    tab: studio ? "studio" : "agent",
                    chat: studio ? undefined : "new",
                    analyticsPost: { ...reference.data, intent },
                  }}
                >
                  {label}
                </Link>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuItem
            onSelect={() => {
              const url = publicDiscoverEvidenceUrl(item.remotePostUrl);
              const prompt = [
                "Analyze this published post using Bento MCP, with observed metrics and their retrieval dates.",
                "Use list_workspaces, then read_workspace_data for the social_posts source in the right workspace.",
                `Platform: ${item.provider}. Connection: ${item.connectionId}. Post ID: ${item.remotePostId}.`,
                ...(url ? [`Source: ${url}`] : []),
              ].join("\n");
              void navigator.clipboard.writeText(prompt).then(
                () => toast.success("Agent prompt copied."),
                () => toast.error("Agent prompt could not be copied."),
              );
            }}
          >
            Copy Agent prompt
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function ProviderDataEmpty({
  provider,
  period = false,
}: {
  provider: SocialProvider;
  period?: boolean;
}) {
  return (
    <div className="mt-5 rounded-xl border border-dashed border-border bg-[#fafbfe] p-6 text-center">
      <BarChart3 className="mx-auto size-6 text-muted-foreground" />
      <p className="mt-3 text-sm font-semibold">
        {period ? "No posts in this period" : "Historical content is not available yet"}
      </p>
      <p className="mx-auto mt-1 max-w-lg text-xs leading-5 text-muted-foreground">
        {socialProviderEmptyStateMessage(provider)}
      </p>
    </div>
  );
}

function compactMetric(value: number | null) {
  return value === null
    ? "N/A"
    : new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(
        value,
      );
}

function shortDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
    new Date(value),
  );
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value),
  );
}

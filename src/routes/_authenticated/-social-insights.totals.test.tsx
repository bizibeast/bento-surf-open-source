import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SocialAnalyticsAccount } from "@/lib/social-analytics.functions";
import type { SocialContentInsight } from "@/lib/social-content-insights.server";
import { ActivityHeatmap, InsightsDashboard } from "./social-insights";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) => (
    <a href={to} {...props} />
  ),
}));

const account: SocialAnalyticsAccount = {
  connectionId: "instagram:creator",
  provider: "instagram",
  handle: "creator",
  displayName: "Creator",
  avatarUrl: null,
  followers: 1_200,
  following: 50,
  posts: 40,
  views: 8_000,
  reach: 6_000,
  engagements: 900,
  status: "available",
  note: null,
  fetchedAt: "2026-09-05T12:00:00.000Z",
  refreshing: false,
  refreshStartedAt: null,
};

describe("Social Insights totals", () => {
  it("starts with one reporting control and a scoped visual overview", () => {
    render(
      <InsightsDashboard
        accounts={[account]}
        history={[]}
        content={[]}
        selectedId="all"
        onSelect={vi.fn()}
        refreshing={false}
        onRefresh={vi.fn()}
        displayPeriodDays={30}
        savingDisplayPeriod={false}
        onDisplayPeriodChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "The bigger picture" })).toBeVisible();
    for (const label of ["Current followers", "Views", "Engagements", "Posts published"]) {
      expect(screen.getAllByText(label)[0]).toBeVisible();
    }
    expect(screen.getByText(/1 connected account/)).toBeVisible();
  });

  it("filters X posts, summaries and activity together without paid refreshes", () => {
    const onRefresh = vi.fn();
    const fetcher = vi.spyOn(globalThis, "fetch");
    const x = {
      ...account,
      provider: "twitter" as const,
      connectionId: "x",
      posts: 999,
      views: 99999,
    };
    const content = [1, 15, 100].map((days, index): SocialContentInsight => ({
      connectionId: "x",
      provider: "twitter",
      remotePostId: String(index),
      remotePostUrl: null,
      contentType: "text",
      caption: `Post age ${days} days`,
      thumbnailUrl: null,
      publishedAt: new Date(Date.now() - days * 86400000).toISOString(),
      views: null,
      impressions: 100,
      reach: null,
      engagements: 10,
      likes: 8,
      comments: 2,
      shares: 0,
      saves: 0,
      fetchedAt: new Date().toISOString(),
    }));
    try {
      render(
        <InsightsDashboard
          accounts={[x]}
          history={[]}
          content={content}
          selectedId="x"
          onSelect={vi.fn()}
          refreshing={false}
          onRefresh={onRefresh}
          displayPeriodDays={30}
          savingDisplayPeriod={false}
          onDisplayPeriodChange={vi.fn()}
        />,
      );
      expect(screen.getByRole("button", { name: /^Posts published/ })).toHaveTextContent("2");
      expect(screen.getByRole("button", { name: /^Impressions/ })).toHaveTextContent("200");
      fireEvent.change(screen.getByRole("combobox", { name: "Insights reporting period" }), {
        target: { value: "7" },
      });
      expect(screen.getByRole("button", { name: /^Posts published/ })).toHaveTextContent("1");
      expect(screen.getByRole("button", { name: /^Impressions/ })).toHaveTextContent("100");
      expect(screen.queryByText("Post age 15 days")).not.toBeInTheDocument();
      expect(screen.getByRole("figure", { name: "Impressions chart" })).toBeVisible();
      const chart = screen.getByRole("figure", { name: "Impressions chart" });
      fireEvent.click(within(chart).getByText("View chart data"));
      expect(within(chart).getAllByRole("row")).toHaveLength(8);
      fireEvent.change(screen.getByRole("combobox", { name: "Insights reporting period" }), {
        target: { value: "all" },
      });
      expect(screen.getByRole("button", { name: /^Posts published/ })).toHaveTextContent("3");
      expect(screen.getByRole("button", { name: /^Impressions/ })).toHaveTextContent("300");
      expect(screen.getByText("Post age 100 days")).toBeVisible();
      expect(onRefresh).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      fetcher.mockRestore();
    }
  });

  it("shows every platform and post attached to a hovered heatmap day", async () => {
    const content = (
      provider: SocialContentInsight["provider"],
      connectionId: string,
      remotePostId: string,
      caption: string,
    ): SocialContentInsight => ({
      connectionId,
      provider,
      remotePostId,
      remotePostUrl: null,
      contentType: "video",
      caption,
      thumbnailUrl: null,
      publishedAt: "2026-09-05T10:00:00.000Z",
      views: 100,
      impressions: null,
      reach: 80,
      engagements: 10,
      likes: 8,
      comments: 1,
      shares: 1,
      saves: null,
      fetchedAt: "2026-09-05T12:00:00.000Z",
    });

    render(
      <ActivityHeatmap
        account={account}
        now={new Date("2026-09-05T12:00:00.000Z")}
        content={[
          content("instagram", account.connectionId, "instagram-post", "Instagram launch"),
          content("youtube", "youtube:creator", "youtube-post", "YouTube deep dive"),
        ]}
      />,
    );

    const activityDay = screen.getByRole("button", {
      name: /2 posts across Instagram and YouTube/,
    });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.focus(activityDay);
    expect((await screen.findAllByText("Instagram launch"))[0]).toBeVisible();
    expect(screen.getAllByText("YouTube deep dive")[0]).toBeVisible();
    expect(screen.getAllByLabelText("Instagram post")[0]).toBeVisible();
    expect(screen.getAllByLabelText("YouTube post")[0]).toBeVisible();
  });
});

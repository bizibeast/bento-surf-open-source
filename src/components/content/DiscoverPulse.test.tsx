import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DiscoverPulse } from "./DiscoverPulse";
import type { DiscoverRecommendation } from "@/lib/content-discovery.functions";
const item: DiscoverRecommendation = {
  id: "first",
  fingerprint: "first",
  kind: "trend",
  title: "A gentle creative reset",
  summary: "A small ritual for starting again.",
  sourceUrl: "https://www.instagram.com/reel/example/",
  sourceName: "Instagram",
  sourcePublishedAt: "2026-12-01T10:00:00Z",
  sourceRetrievedAt: "2026-12-10T10:00:00Z",
  reason: "Matches your topic: creative routines.",
  angles: ["Try one small change."],
  metricName: "views",
  metricValue: 1200,
  outlierScore: null,
  feedback: "pending",
  platform: "Instagram",
  author: "Jamie",
  authorUrl: "https://www.instagram.com/jamie/",
  mediaType: "carousel",
  stats: { views: 1200 },
};
it("saves a planning brief with its source and opens posts without starting research", async () => {
  const save = vi.fn().mockResolvedValue(undefined),
    open = vi.fn(),
    fetcher = vi.spyOn(globalThis, "fetch");
  render(
    <DiscoverPulse
      items={[item]}
      winners={[]}
      onOpen={open}
      onCreator={vi.fn()}
      onPlanIdea={save}
    />,
  );
  expect(screen.getByText("Top Instagram in this set").parentElement).toHaveTextContent("1,200");
  expect(screen.getByText("Top TikTok in this set").parentElement).toHaveTextContent("No data");
  fireEvent.click(screen.getByRole("button", { name: "Add to content planner" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "In your planner" })).toBeDisabled(),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      title: item.title,
      planner: expect.objectContaining({
        stage: "researching",
        format: "carousel",
        plannedDate: null,
        research: expect.objectContaining({
          references: [{ url: item.sourceUrl, note: item.reason }],
        }),
      }),
    }),
  );
  const posts = screen.getByRole("heading", { name: "Top posts" }).closest("section")!;
  fireEvent.click(within(posts).getByRole("button"));
  expect(open).toHaveBeenCalledWith(item);
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockRestore();
});
it("does not rank unknown view counts or treat absent data as zero", () => {
  render(
    <DiscoverPulse
      items={[{ ...item, stats: {} }]}
      winners={[]}
      onOpen={vi.fn()}
      onCreator={vi.fn()}
    />,
  );
  expect(screen.getAllByText("No data")).toHaveLength(3);
  expect(
    screen.getByText("Measured posts from your loaded feed will appear here."),
  ).toBeInTheDocument();
});

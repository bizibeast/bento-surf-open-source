import type { ComponentType, ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/social-analytics.functions", async (original) => ({
  ...(await original<typeof import("@/lib/social-analytics.functions")>()),
  getSocialAnalytics: load,
}));
import { Route } from "./social-insights";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("picks up automatic refreshes while idle and polls an active refresh through completion", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const account = {
    connectionId: "instagram",
    provider: "instagram",
    handle: "creator",
    displayName: "Creator",
    avatarUrl: null,
    followers: 10,
    following: null,
    posts: 1,
    views: 100,
    reach: 50,
    engagements: 2,
    status: "available",
    note: null,
    fetchedAt: new Date().toISOString(),
    nextRefreshAt: new Date(Date.now() + 86_400_000).toISOString(),
    refreshing: false,
    refreshStartedAt: null,
    initialImportActive: false,
  };
  const data = {
    locked: false,
    accounts: [account],
    history: [],
    content: [],
    displayPeriodDays: 30,
  };
  load
    .mockReset()
    .mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ ...data, accounts: [{ ...account, refreshing: true }] })
    .mockResolvedValue({ ...data, accounts: [{ ...account, followers: 20 }] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Page = Route.options.component as ComponentType;
  const view = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Updated every 24 hours")).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Refreshing insights…")).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Updated every 24 hours")).toBeVisible();
    expect(client.getQueryData(["social-analytics"])).toMatchObject({
      accounts: [{ followers: 20, refreshing: false }],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(load).toHaveBeenCalledTimes(3);
  } finally {
    view.unmount();
    client.clear();
  }
});

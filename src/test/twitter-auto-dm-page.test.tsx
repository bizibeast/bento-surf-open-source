/* eslint-disable @typescript-eslint/no-explicit-any -- Isolate the page's router and data boundaries. */
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTwitterTriggerReadiness } from "@/lib/twitter-auto-dm";

const mocks = vi.hoisted(() => ({ dashboard: {} as any, save: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: any) => ({ options, useSearch: () => ({ tab: "automations" }) }),
  useNavigate: () => vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: mocks.dashboard, isLoading: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: (options: any) => ({
    isPending: false,
    mutate: async () => {
      await options.mutationFn();
      options.onSuccess?.();
    },
  }),
}));
vi.mock("@/lib/twitter-auto-dm.functions", () => ({
  getTwitterAutoDmDashboard: vi.fn(),
  saveTwitterAutoDmAutomation: mocks.save,
  setTwitterAutoDmEnabled: vi.fn(),
  deleteTwitterAutoDmAutomation: vi.fn(),
  enableTwitterAutoDmDelivery: vi.fn(),
  preflightTwitterAutoDmAutomation: vi.fn(),
}));
vi.mock("@/lib/webmcp", () => ({ useWebMcpTools: vi.fn() }));
vi.mock("@/components/AppHeader", () => ({
  AppHeader: ({ actions }: { actions: ReactNode }) => <header>{actions}</header>,
}));
vi.mock("@/components/AutoDmDelaySettings", () => ({ AutoDmDelaySettings: () => null }));
vi.mock("@/components/DmAutomationPlatformNav", () => ({ DmAutomationPlatformNav: () => null }));
vi.mock("@/components/UpgradeDialog", () => ({ UpgradeDialog: () => null }));
vi.mock("@/components/settings/TwitterAutoDmConnect", () => ({ TwitterAutoDmConnect: () => null }));
vi.mock("@/components/settings/SettingsIntegrationsLink", () => ({
  SettingsIntegrationsLink: () => null,
}));
vi.mock("@/components/MicroAppPanel", () => ({
  MicroAppPanel: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  MicroAppStatCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MicroAppTabMotion: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import { Route } from "@/routes/_authenticated/auto-dms.twitter";
const Page = Route.options.component as () => ReactNode;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("bento:twitter-auto-dm-onboarding-dismissed:v1", "true");
  const connection = {
    status: "active",
    connection_health: "healthy",
    reauth_required: false,
    scopes: ["tweet.read", "users.read", "dm.read", "dm.write", "offline.access"],
    webhook_fields: ["direct_messages"],
    token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    last_verified_at: new Date().toISOString(),
  };
  mocks.dashboard = {
    locked: false,
    advancedAutoDm: true,
    configured: true,
    automations: [],
    activity: [],
    connections: [
      {
        id: "account",
        handle: "creator",
        ready: true,
        needsReconnect: false,
        triggerReadiness: getTwitterTriggerReadiness(connection),
      },
    ],
  };
});
afterEach(cleanup);

describe("X Auto-DM setup with DM-only delivery", () => {
  it("starts with a supported DM rule and blocks unsupported enabled rules before saving", async () => {
    render(<Page />);
    fireEvent.click(screen.getAllByRole("button", { name: "New Auto-DM" })[0]);
    expect(screen.getByRole("button", { name: "Save Auto-DM" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Replies to your post" }));
    expect(screen.getByRole("status")).toHaveTextContent("X reply triggers are not enabled");
    expect(screen.getByRole("button", { name: "Save Auto-DM" })).toBeDisabled();
    fireEvent.click(screen.getByRole("switch", { name: "Enable automation" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Auto-DM" }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        data: expect.objectContaining({ enabled: false, triggerType: "mention_keyword" }),
      }),
    );
    expect(await screen.findByText("Your X Auto-DM is saved paused")).toBeInTheDocument();
    expect(screen.queryByText("Your first X Auto-DM is live")).not.toBeInTheDocument();
  });

  it("warns about unsupported onboarding templates and still offers DM setup", () => {
    localStorage.clear();
    render(<Page />);
    expect(
      screen.getAllByText("Account setup needed. You can save this rule paused."),
    ).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /Reply to a DM keyword/ }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Auto-DM" })).toBeEnabled();
  });
});

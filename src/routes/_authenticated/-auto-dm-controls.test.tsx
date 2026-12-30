import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ instagram: vi.fn(), facebook: vi.fn(), navigate: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    useSearch: () => ({ tab: "automations" }),
  }),
  useNavigate: () => mocks.navigate,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/instagram-auto-dm.functions", () => ({
  getInstagramAutoDmDashboard: vi.fn(),
  setInstagramAutoDmEnabled: mocks.instagram,
  deleteInstagramAutoDmAutomation: vi.fn(),
  enableInstagramAutoDmWebhooks: vi.fn(),
  getInstagramAutoDmMedia: vi.fn(),
  preflightInstagramAutoDmAutomation: vi.fn(),
  saveInstagramAutoDmAutomation: vi.fn(),
}));
vi.mock("@/lib/facebook-auto-dm.functions", () => ({
  getFacebookAutoDmDashboard: vi.fn(),
  setFacebookAutoDmEnabled: mocks.facebook,
  deleteFacebookAutoDmAutomation: vi.fn(),
  enableFacebookAutoDmWebhooks: vi.fn(),
  getFacebookAutoDmMedia: vi.fn(),
  preflightFacebookAutoDmAutomation: vi.fn(),
  saveFacebookAutoDmAutomation: vi.fn(),
}));
vi.mock("@/lib/webmcp", () => ({ useWebMcpTools: vi.fn() }));
vi.mock("@/components/UpgradeDialog", () => ({ UpgradeDialog: () => null }));
import { Route as InstagramRoute } from "./auto-dms.instagram";
import { Route as FacebookRoute } from "./auto-dms.facebook";

beforeEach(() => vi.clearAllMocks());
it.each([
  ["instagram", InstagramRoute, mocks.instagram],
  ["facebook", FacebookRoute, mocks.facebook],
] as const)(
  "shows all saved %s rules and can turn them off and on without a connection",
  async (provider, route, toggle) => {
    const rules = Array.from({ length: 10 }, (_, index) => ({
      id: `saved-${index}`,
      connectionId: "archived",
      connectionHandle: "creator",
      name: `Saved rule ${index}`,
      triggerType: "comment_keyword",
      keywords: ["guide"],
      excludedKeywords: [],
      matchType: "contains",
      mediaScope: "any",
      mediaIds: [],
      replyMessage: "Here is the saved guide",
      replyMessages: ["Here is the saved guide"],
      openingMessages: [],
      publicReplyMessages: [],
      emailPromptMessages: [],
      followPromptMessages: [],
      enabled: index === 0,
      connectionReady: false,
      connectionNeedsReconnect: true,
      connectionReadinessMessage: "Reconnect to resume delivery.",
    }));
    const dashboard = {
      locked: false,
      plan: "creator_plus",
      advancedAutoDm: true,
      configured: true,
      metaAccessLevel: "advanced_access",
      generalCustomerAccess: true,
      connections: [],
      automations: rules,
      activity: [],
      workflows: [],
    };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    queryClient.setQueryData([`${provider}-auto-dm`], dashboard);
    toggle.mockImplementation(async ({ data }: { data: { id: string; enabled: boolean } }) => ({
      ...dashboard,
      automations: rules.map((rule) =>
        rule.id === data.id ? { ...rule, enabled: data.enabled } : rule,
      ),
    }));
    const Page = (route as unknown as { component: ComponentType }).component;
    render(
      <QueryClientProvider client={queryClient}>
        <Page />
      </QueryClientProvider>,
    );
    for (let index = 0; index < 10; index++)
      expect(
        await screen.findByRole("heading", { name: `Saved rule ${index}` }),
      ).toBeInTheDocument();
    const off = screen.getByRole("switch", { name: "Disable automation" });
    expect(off).toBeEnabled();
    fireEvent.click(off);
    await waitFor(() =>
      expect(toggle).toHaveBeenCalledWith({ data: { id: "saved-0", enabled: false } }),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("switch", { name: "Enable automation" })).toHaveLength(10),
    );
    fireEvent.click(screen.getAllByRole("switch", { name: "Enable automation" })[0]);
    await waitFor(() =>
      expect(toggle).toHaveBeenCalledWith({ data: { id: "saved-0", enabled: true } }),
    );
    expect(await screen.findByText("On · waiting for connection")).toBeInTheDocument();
    queryClient.clear();
  },
);

import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "./_authenticated";

const state = vi.hoisted(() => ({
  location: { pathname: "/content", search: {} as Record<string, string | undefined> },
  queryClient: { invalidateQueries: vi.fn() },
  router: { invalidate: vi.fn() },
  navigate: vi.fn(),
  setTheme: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  useRouterState: () => state.location,
  useNavigate: () => state.navigate,
  useRouter: () => state.router,
  Outlet: () => <main data-testid="workspace">Workspace content</main>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => state.queryClient,
}));
vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light", setTheme: state.setTheme }),
}));
vi.mock("@/components/onboarding/AppSetupGuide", () => ({ AppSetupGuide: () => null }));
vi.mock("@/components/AppSidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/FeaturebaseHub", () => ({ FeaturebaseHub: () => null }));
vi.mock("@/components/FeaturebaseIdentitySync", () => ({ FeaturebaseIdentitySync: () => null }));
vi.mock("@/components/FontApplier", () => ({ FontApplier: () => null }));
vi.mock("@/lib/webmcp-tools", () => ({ createAuthenticatedWebMcpTools: () => [] }));
vi.mock("@/lib/webmcp", () => ({ useWebMcpTools: vi.fn() }));

const AuthLayout = Route.options.component!;
const viewport = () => screen.getByTestId("workspace").parentElement!;
let visualViewport: EventTarget & { height: number; scale: number };

beforeEach(() => {
  state.location = { pathname: "/content", search: {} };
  visualViewport = Object.assign(new EventTarget(), { height: 844, scale: 1 });
  vi.stubGlobal("visualViewport", visualViewport);
});
afterEach(() => vi.unstubAllGlobals());

describe("authenticated workspace scrolling", () => {
  it.each([
    { tab: "studio" },
    { tab: "studio", tool: "carousel", creativeProject: "creative-project" },
    { tab: "studio", tool: "thumbnail", creativeProject: "creative-project" },
    { tab: "studio", tool: "video", creativeProject: "creative-project" },
    { tab: "planner" },
    { tab: "discover" },
  ])("allows document scrolling for %j", (search) => {
    state.location.search = search;
    render(<AuthLayout />);
    expect(viewport()).not.toHaveClass("overflow-hidden");
    expect(viewport()).not.toHaveClass("h-dvh");
    expect(viewport().style.height).toBe("");
  });

  it.each([{ tab: "agent" }, { tab: "brain" }, { tab: "studio", project: "legacy-project" }])(
    "keeps the chat viewport fitted to the keyboard for %j",
    (search) => {
      state.location.search = search;
      render(<AuthLayout />);
      expect(viewport()).toHaveClass("app-agent-viewport", "overflow-hidden");
      expect(viewport().style.height).toBe("844px");
      act(() => {
        visualViewport.height = 500;
        visualViewport.dispatchEvent(new Event("resize"));
      });
      expect(viewport().style.height).toBe("500px");
    },
  );

  it("releases the chat height and resize listener when navigating to Studio", () => {
    state.location.search = { tab: "agent" };
    const { rerender } = render(<AuthLayout />);
    expect(viewport().style.height).toBe("844px");
    state.location.search = { tab: "studio" };
    rerender(<AuthLayout />);
    expect(viewport()).not.toHaveClass("overflow-hidden");
    expect(viewport().style.height).toBe("");
    act(() => {
      visualViewport.height = 500;
      visualViewport.dispatchEvent(new Event("resize"));
    });
    expect(viewport().style.height).toBe("");
    state.location.search = { tab: "agent" };
    rerender(<AuthLayout />);
    expect(viewport()).toHaveClass("overflow-hidden");
    expect(viewport().style.height).toBe("500px");
  });
});

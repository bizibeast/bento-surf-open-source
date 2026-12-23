import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_NAV_GROUPS, AppSidebar } from "./AppSidebar";

const routerState = vi.hoisted(() => ({
  pathname: "/link",
  search: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    to: string;
    search?: Record<string, unknown>;
    children: ReactNode;
  }) => (
    <a
      href={`${to}${search ? `?${new URLSearchParams(search as Record<string, string>)}` : ""}`}
      {...props}
    >
      {children}
    </a>
  ),
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string; search: Record<string, unknown> } }) => unknown;
  }) => select({ location: routerState }),
}));
vi.mock("./WorkspaceMenu", () => ({
  WorkspaceMenu: () => <button type="button" aria-label="Open workspace menu" />,
}));

function renderSidebar(collapsed = false, onCollapsedChange = vi.fn()) {
  return render(
    <AppSidebar
      profile={{ display_name: "Yash", username: "yash" }}
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
    />,
  );
}

describe("AppSidebar", () => {
  afterEach(() => {
    routerState.pathname = "/link";
    routerState.search = {};
    vi.unstubAllGlobals();
  });

  it("groups creator tools in the requested order and pins Earn above the profile", () => {
    expect(
      APP_NAV_GROUPS.map(({ label, items }) => [label, items.map((item) => item.label)]),
    ).toEqual([
      ["Create", ["Studio", "Content Planner", "Benny", "Discover", "MCP"]],
      ["Grow", ["Post Scheduler", "Auto DMs", "Social Insights"]],
      [
        "Monetize",
        ["Link", "Store", "E-courses", "Priority DM", "Calendar", "Community", "Newsletter"],
      ],
    ]);

    renderSidebar();
    const sidebar = screen.getByRole("complementary", { name: "App navigation" });
    expect(sidebar).toHaveAttribute("data-app-navigation");
    const navigation = within(sidebar).getByRole("navigation", { name: "Creator tools" });
    expect(navigation).toHaveClass("overflow-y-auto", "flex-1");
    expect(
      within(navigation)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Create", "Grow", "Monetize"]);
    expect(within(navigation).queryByText("APPS")).not.toBeInTheDocument();
    expect(within(navigation).queryByRole("link", { name: "Earn" })).not.toBeInTheDocument();
    const earn = within(sidebar).getByRole("link", { name: "Earn" });
    const profile = within(sidebar).getByRole("button", { name: "Open workspace menu" });
    expect(earn).toHaveAttribute("href", "/earn");
    expect(earn.compareDocumentPosition(profile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const home = within(navigation).getByRole("link", { name: "Home" });
    expect(home).toHaveAttribute("href", "/home");
    expect(
      home.compareDocumentPosition(within(navigation).getByRole("button", { name: "Create" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps Home discoverable and active in the collapsed sidebar", () => {
    routerState.pathname = "/home";
    renderSidebar(true);
    const home = screen.getByRole("link", { name: "Home" });
    expect(home).toHaveAttribute("aria-current", "page");
    expect(home).toHaveAttribute("title", "Home");
  });

  it.each([false, true])("links E-courses to its own workspace when collapsed=%s", (collapsed) => {
    routerState.pathname = "/courses";
    renderSidebar(collapsed);
    const course = screen.getByRole("link", { name: "E-courses" });
    expect(course).toHaveAttribute("href", "/courses");
    expect(course).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Monetize" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("opens the current section and toggles other sections independently", () => {
    renderSidebar();
    const sidebar = screen.getByRole("complementary", { name: "App navigation" });
    const monetize = within(sidebar).getByRole("button", { name: "Monetize" });
    const create = within(sidebar).getByRole("button", { name: "Create" });
    const grow = within(sidebar).getByRole("button", { name: "Grow" });

    expect(monetize).toHaveAttribute("aria-expanded", "true");
    expect(create).toHaveAttribute("aria-expanded", "true");
    expect(within(sidebar).getByRole("link", { name: "Link" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    fireEvent.click(create);
    expect(create).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(create);
    expect(create).toHaveAttribute("aria-expanded", "true");
    expect(monetize).toHaveAttribute("aria-expanded", "true");
    expect(within(sidebar).getByRole("link", { name: "Benny" })).toHaveAttribute(
      "href",
      "/content?tab=agent",
    );
    for (const label of ["Brain", "Routine"]) {
      expect(within(sidebar).queryByRole("link", { name: label })).not.toBeInTheDocument();
    }
    expect(within(sidebar).getByRole("link", { name: "Studio" })).toHaveAttribute(
      "href",
      "/content?tab=studio",
    );
    expect(within(sidebar).getByRole("link", { name: "Content Planner" })).toHaveAttribute(
      "href",
      "/content?tab=planner",
    );
    expect(within(sidebar).getByRole("link", { name: "MCP" })).toHaveAttribute("href", "/mcp");
    expect(within(sidebar).getByRole("link", { name: "Discover" })).toHaveAttribute(
      "href",
      "/content?tab=discover",
    );

    fireEvent.click(grow);
    expect(grow).toHaveAttribute("aria-expanded", "true");
    expect(create).toHaveAttribute("aria-expanded", "true");
    expect(within(sidebar).getByRole("link", { name: "Post Scheduler" })).toHaveAttribute(
      "href",
      "/post-scheduler",
    );
    expect(within(sidebar).getByRole("link", { name: "Auto DMs" })).toHaveAttribute(
      "href",
      "/auto-dms",
    );
    expect(within(sidebar).getByRole("link", { name: "Social Insights" })).toHaveAttribute(
      "href",
      "/social-insights",
    );
    expect(within(sidebar).getByRole("link", { name: "Discover" })).toHaveAttribute(
      "href",
      "/content?tab=discover",
    );
    fireEvent.click(grow);
    expect(grow).toHaveAttribute("aria-expanded", "false");
    expect(create).toHaveAttribute("aria-expanded", "true");
    expect(within(sidebar).getByRole("link", { name: "Discover" })).toBeVisible();
  });

  it("expands on hover and collapses on leave", () => {
    const onCollapsedChange = vi.fn();
    const { rerender } = renderSidebar(true, onCollapsedChange);
    const sidebar = screen.getByRole("complementary", { name: "App navigation" });
    expect(within(sidebar).getByRole("button", { name: "Monetize" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    fireEvent.mouseEnter(sidebar);
    expect(onCollapsedChange).toHaveBeenCalledWith(false);

    rerender(
      <AppSidebar
        profile={{ display_name: "Yash", username: "yash" }}
        collapsed={false}
        onCollapsedChange={onCollapsedChange}
      />,
    );
    fireEvent.mouseLeave(sidebar);
    expect(onCollapsedChange).toHaveBeenLastCalledWith(true);
  });

  it("preserves desktop collapse state across app routes", () => {
    const onCollapsedChange = vi.fn();
    const { rerender } = renderSidebar(true, onCollapsedChange);
    routerState.pathname = "/store";
    rerender(
      <AppSidebar
        profile={{ display_name: "Yash", username: "yash" }}
        collapsed
        onCollapsedChange={onCollapsedChange}
      />,
    );
    expect(screen.getByRole("complementary", { name: "App navigation" })).toHaveClass("w-16");
    expect(onCollapsedChange).not.toHaveBeenCalled();
  });

  it("keeps keyboard expansion while focus moves between navigation controls", () => {
    const onCollapsedChange = vi.fn();
    renderSidebar(true, onCollapsedChange);
    const sidebar = screen.getByRole("complementary", { name: "App navigation" });
    const home = within(sidebar).getByRole("link", { name: "Home" });
    const monetize = within(sidebar).getByRole("button", { name: "Monetize" });
    fireEvent.focus(home);
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
    onCollapsedChange.mockClear();
    fireEvent.blur(home, { relatedTarget: monetize });
    expect(onCollapsedChange).not.toHaveBeenCalled();
    fireEvent.blur(monetize, { relatedTarget: document.body });
    expect(onCollapsedChange).toHaveBeenLastCalledWith(true);
  });

  it.each(["/email-marketing", "/email-marketing/newsletters/example"])(
    "marks Newsletter active at %s",
    (pathname) => {
      routerState.pathname = pathname;
      renderSidebar();
      expect(screen.getByRole("link", { name: "Newsletter" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    },
  );

  it("opens Grow and marks Post Scheduler active on its route", () => {
    routerState.pathname = "/post-scheduler";
    renderSidebar();
    const sidebar = screen.getByRole("complementary", { name: "App navigation" });
    expect(within(sidebar).getByRole("button", { name: "Grow" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(sidebar).getByRole("link", { name: "Post Scheduler" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it.each([
    ["Benny", { tab: "agent" }],
    ["Benny", { tab: "brain" }],
    ["Studio", { tab: "studio" }],
    ["Content Planner", { tab: "planner" }],
    ["Benny", { tab: "agent", routines: true }],
    ["Discover", { tab: "discover" }],
  ])("marks %s active for its Content view", (label, search) => {
    routerState.pathname = "/content";
    routerState.search = search;
    renderSidebar();
    expect(screen.getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Create" })).toHaveAttribute("aria-expanded", "true");
    if (label !== "Benny")
      expect(screen.getByRole("link", { name: "Benny" })).not.toHaveAttribute(
        "aria-current",
        "page",
      );
  });

  it("opens mobile navigation with Earn pinned outside the scroll area", async () => {
    renderSidebar(true);
    const trigger = screen.getByRole("button", { name: "Open app navigation" });
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "App navigation" });
    expect(dialog).toHaveAttribute("data-app-navigation");
    const navigation = within(dialog).getByRole("navigation", { name: "Creator tools" });
    expect(within(dialog).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/home");
    expect(dialog).toHaveClass("h-dvh", "overflow-hidden");
    expect(navigation).toHaveClass("min-h-0", "overflow-y-auto", "overscroll-contain");
    expect(within(navigation).queryByRole("link", { name: "Earn" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Earn" })).toHaveAttribute("href", "/earn");
    expect(within(dialog).getByRole("button", { name: "Create" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(dialog).getByRole("link", { name: "MCP" })).toHaveAttribute("href", "/mcp");
    expect(
      within(navigation)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Home",
      "Studio",
      "Content Planner",
      "Benny",
      "Discover",
      "MCP",
      "Link",
      "Store",
      "E-courses",
      "Priority DM",
      "Calendar",
      "Community",
      "Newsletter",
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Grow" }));
    expect(within(dialog).getByRole("link", { name: "Post Scheduler" })).toHaveAttribute(
      "href",
      "/post-scheduler",
    );

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App navigation" })).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it("releases the mobile dialog when the viewport becomes desktop-sized", async () => {
    let onChange: (() => void) | undefined;
    const media = {
      matches: false,
      addEventListener: vi.fn((_event: string, listener: () => void) => {
        onChange = listener;
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => media),
    );
    renderSidebar(true);

    fireEvent.click(screen.getByRole("button", { name: "Open app navigation" }));
    expect(screen.getByRole("dialog", { name: "App navigation" })).toBeInTheDocument();

    media.matches = true;
    onChange?.();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "App navigation" })).not.toBeInTheDocument(),
    );
  });
});

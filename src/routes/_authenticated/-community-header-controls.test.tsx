import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { expect, it, vi } from "vitest";
import { getCommunityWorkspace } from "@/lib/community.functions";
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    ...options,
    useSearch: () => ({ tab: "overview" }),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/community.functions", () => ({ getCommunityWorkspace: vi.fn() }));
vi.mock("@/components/commerce/WorkspaceProductComposer", () => ({
  WorkspaceProductComposer: () => null,
}));
vi.mock("@/components/community/CommunityBrandingEditor", () => ({
  CommunityBrandingEditor: ({ field }: { field?: string }) => <p>{field || "all"} editor</p>,
}));
import { Route } from "./community";

it("keeps two page tabs, opens targeted image editors, and puts member controls in settings", async () => {
  const selected = {
    id: "p",
    title: "Makers",
    kind: "paid_community",
    public_slug: "makers",
    status: "published",
    settings: {},
  };
  vi.mocked(getCommunityWorkspace).mockResolvedValue({
    selected,
    products: [selected],
    creatorUsername: "maya",
    members: [],
    posts: [],
    comments: [],
    stats: { activeMembers: 0, paidMembers: 0, invitedMembers: 0, posts: 0, comments: 0 },
  } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Page = (Route as unknown as { component: ComponentType }).component;
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Makers" });
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Overview", "Content"]);
  for (const [name, field] of [
    ["Edit community profile picture", "avatar"],
    ["Edit community cover", "cover"],
  ]) {
    fireEvent.click(screen.getByRole("button", { name }));
    const dialog = screen.getByRole("dialog", { name });
    expect(within(dialog).getByText(`${field} editor`)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  }
  fireEvent.click(screen.getByRole("button", { name: /^Community settings$/ }));
  const settings = screen.getByRole("dialog", { name: "Community settings" });
  expect(within(settings).getByRole("heading", { name: "Member experience" })).toBeVisible();
  fireEvent.click(within(settings).getByRole("tab", { name: "Members & access" }));
  expect(within(settings).getByRole("heading", { name: "Give someone access" })).toBeVisible();
});

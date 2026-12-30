import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { expect, it, vi } from "vitest";
import { getCommunityWorkspace } from "@/lib/community.functions";
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    ...options,
    useSearch: () => ({ tab: "settings", community: undefined }),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/community.functions", () => ({
  getCommunityWorkspace: vi.fn(),
  saveCommunitySettings: vi.fn(),
  deleteCreatorCommunity: vi.fn(),
}));
vi.mock("@/components/commerce/WorkspaceProductComposer", () => ({
  WorkspaceProductComposer: () => null,
}));
vi.mock("@/components/community/CommunityBrandingEditor", () => ({
  CommunityBrandingEditor: () => null,
}));
import { Route } from "./community";

it("keeps unsaved member-experience text after the same community's appearance refreshes", async () => {
  const selected = {
    id: "22222222-2222-4222-8222-222222222222",
    kind: "paid_community",
    title: "Makers",
    public_slug: "makers",
    status: "published",
    cover_url: null,
    updated_at: "2026-11-29T10:00:00Z",
    settings: { welcomeMessage: "Server welcome", rules: "Server rules", allowMemberPosts: true },
  };
  const data = {
    selected,
    products: [
      selected,
      { ...selected, id: "33333333-3333-4333-8333-333333333333", title: "Another community" },
    ],
    locked: false,
    creatorUsername: "maya",
    members: [],
    posts: [],
    comments: [],
    stats: { activeMembers: 0, paidMembers: 0, invitedMembers: 0, posts: 0, comments: 0 },
  };
  vi.mocked(getCommunityWorkspace).mockResolvedValue(data as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Page = (Route as unknown as { component: ComponentType }).component;
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText(/Welcome message/), {
    target: { value: "Unsaved welcome draft" },
  });
  expect(screen.getByRole("dialog", { name: "Community settings" })).toBeVisible();
  fireEvent.change(screen.getByLabelText(/Community guidelines/), {
    target: { value: "Unsaved rules draft" },
  });
  fireEvent.click(screen.getByRole("checkbox"));
  const refreshed = {
    ...selected,
    cover_url: "https://cdn.example.com/updated-cover.jpg",
    updated_at: "2026-11-29T11:00:00Z",
    settings: {
      ...selected.settings,
      communityAvatarUrl: "https://cdn.example.com/new-avatar.jpg",
    },
  };
  act(() =>
    client.setQueryData(["community-workspace", undefined], {
      ...data,
      selected: refreshed,
      products: [refreshed],
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("img", { name: "Makers cover", hidden: true })).toHaveAttribute(
      "src",
      refreshed.cover_url,
    ),
  );
  expect(screen.getByLabelText(/Welcome message/)).toHaveValue("Unsaved welcome draft");
  expect(screen.getByLabelText(/Community guidelines/)).toHaveValue("Unsaved rules draft");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});

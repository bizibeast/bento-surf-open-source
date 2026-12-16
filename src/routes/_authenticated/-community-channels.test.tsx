import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { expect, it, vi } from "vitest";
import { getCommunityWorkspace, createCreatorCommunityPost } from "@/lib/community.functions";
import {
  getCreatorCommunityChannels,
  getCreatorCommunityFeed,
  saveCommunityChannel,
} from "@/lib/community-channels.functions";
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    ...options,
    useSearch: () => ({ tab: "content" }),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/community.functions", () => ({
  getCommunityWorkspace: vi.fn(),
  createCreatorCommunityPost: vi.fn(),
  createCreatorCommunityComment: vi.fn(),
  deleteCommunityPost: vi.fn(),
  setCommunityPostPinned: vi.fn(),
  moderateCommunityContent: vi.fn(),
}));
vi.mock("@/lib/community-channels.functions", () => ({
  getCreatorCommunityChannels: vi.fn(),
  getCreatorCommunityFeed: vi.fn(),
  saveCommunityChannel: vi.fn(),
  createCommunityChannel: vi.fn(),
}));
vi.mock("@/components/commerce/WorkspaceProductComposer", () => ({
  WorkspaceProductComposer: () => null,
}));
import { Route } from "./community";
const general = {
  id: "general",
  product_id: "p",
  creator_id: "c",
  name: "General",
  description: "Introductions",
  position: 0,
  posting_mode: "members",
  archived_at: null,
  created_at: "2026-12-03T00:00:00Z",
  updated_at: "2026-12-03T00:00:00Z",
};
it("selects channel before publishing and keeps composer above feed", async () => {
  const selected = {
    id: "p",
    title: "Makers",
    public_slug: "makers",
    kind: "paid_community",
    status: "published",
    settings: {},
  };
  vi.mocked(getCommunityWorkspace).mockResolvedValue({
    selected,
    creatorUsername: "maya",
    products: [selected],
    members: [],
    posts: [],
    comments: [],
    stats: { activeMembers: 0, paidMembers: 0, invitedMembers: 0, posts: 0, comments: 0 },
  } as never);
  vi.mocked(getCreatorCommunityChannels).mockResolvedValue([
    general,
    {
      ...general,
      id: "announcements",
      name: "Announcements",
      position: 1,
      posting_mode: "creator",
    },
  ] as never);
  vi.mocked(getCreatorCommunityFeed).mockResolvedValue({
    posts: [
      {
        id: "post",
        author_name: "Maya",
        author_kind: "creator",
        body: "Earlier update",
        like_count: 5,
        created_at: general.created_at,
      },
    ],
    comments: [],
  } as never);
  vi.mocked(createCreatorCommunityPost).mockResolvedValue({} as never);
  vi.mocked(saveCommunityChannel).mockResolvedValue(general as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Page = (Route as unknown as { component: ComponentType }).component;
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(getCreatorCommunityChannels).toHaveBeenCalled(), { timeout: 5000 });
  fireEvent.click(await screen.findByRole("button", { name: "Announcements" }, { timeout: 5000 }));
  await waitFor(() =>
    expect(getCreatorCommunityFeed).toHaveBeenCalledWith({
      data: { productId: "p", channelId: "announcements" },
    }),
  );
  const composer = screen.getByPlaceholderText(/Share an update/);
  expect(
    composer.compareDocumentPosition(await screen.findByText("Earlier update")) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(composer.closest(".lg\\:sticky")).toBeNull();
  expect(screen.getByText("5 likes")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Like post" })).not.toBeInTheDocument();
  fireEvent.change(composer, { target: { value: "New update" } });
  fireEvent.click(screen.getByRole("button", { name: "Publish update" }));
  await waitFor(() =>
    expect(createCreatorCommunityPost).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ channelId: "announcements", body: "New update" }),
      }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Channel settings" }));
  fireEvent.change(screen.getByLabelText("Channel name"), { target: { value: "News" } });
  fireEvent.click(screen.getByRole("button", { name: "Save channel" }));
  await waitFor(() =>
    expect(saveCommunityChannel).toHaveBeenCalledWith({
      data: expect.objectContaining({
        channelId: "announcements",
        name: "News",
        expectedUpdatedAt: general.updated_at,
      }),
    }),
  );
});

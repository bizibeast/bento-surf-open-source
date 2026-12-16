import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ data: null as unknown }));
const mocks = vi.hoisted(() => ({ like: vi.fn(), access: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    ...options,
    useLoaderData: () => state.data,
    useParams: () => ({ token: "private-community-token" }),
  }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/commerce.functions", () => ({
  getCommerceAccess: mocks.access,
  setCommerceCommunityPostLike: mocks.like,
  cancelCommerceBooking: vi.fn(),
  createCommerceBooking: vi.fn(),
  createCommerceCommunityComment: vi.fn(),
  createCommerceCommunityPost: vi.fn(),
  markCommerceCommunityNotificationsRead: vi.fn(),
  moderateCommerceCommunityContent: vi.fn(),
  saveCommerceCommunityPreferences: vi.fn(),
  setCommerceCourseLessonProgress: vi.fn(),
}));
vi.mock("@/lib/booking.functions", () => ({ getAvailableCommerceBookingSlots: vi.fn() }));
vi.mock("@/lib/webmcp", () => ({
  useWebMcpTools: vi.fn(),
  webMcpResult: vi.fn(),
  requireWebMcpUserConfirmation: vi.fn(),
}));
import { Route } from "./access.$token";
const Page = (Route as unknown as { component: ComponentType }).component;
function access(channel = "channel-a") {
  return {
    product: {
      id: "community",
      kind: "paid_community",
      title: "Private community",
      settings: { allowMemberPosts: true },
    },
    creator: { username: "owner", display_name: "Owner", avatar_url: null, theme: "dark" },
    grant: { id: "grant", buyer_email: "member@example.test", member_name: "Member" },
    posts: [
      {
        id: "post-" + channel,
        channel_id: channel,
        author_kind: "creator",
        author_name: "Owner",
        body: "Update " + channel,
        is_pinned: false,
        created_at: "2026-12-03",
        like_count: channel === "channel-a" ? 0 : 7,
        liked_by_member: false,
      },
    ],
    comments: [],
    communityNotifications: [],
    subscription: null,
    selectedCommunityChannelId: channel,
    communityChannels: ["channel-a", "channel-b"].map((id, position) => ({
      id,
      product_id: "community",
      creator_id: "creator",
      name: id,
      description: "",
      posting_mode: "members",
      archived_at: null,
      position,
      created_at: "2026-12-03",
      updated_at: "2026-12-03",
    })),
    serverNow: "2026-12-03T00:00:00.000Z",
  };
}
function mount() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  state.data = access();
});
afterEach(cleanup);

describe("member likes in the access route", () => {
  it("applies authoritative like and unlike results to the current posts", async () => {
    mocks.like
      .mockResolvedValueOnce({ post_id: "post-channel-a", like_count: 1, liked_by_member: true })
      .mockResolvedValueOnce({ post_id: "post-channel-a", like_count: 0, liked_by_member: false });
    mount();
    const like = screen.getByRole("button", { name: "Like post" });
    fireEvent.click(like);
    await waitFor(() => expect(like).toHaveAttribute("aria-pressed", "true"));
    expect(like).toHaveTextContent("1");
    fireEvent.click(like);
    await waitFor(() => expect(like).toHaveAttribute("aria-pressed", "false"));
    expect(like).toHaveTextContent("0");
    expect(mocks.like).toHaveBeenNthCalledWith(2, {
      data: { token: "private-community-token", postId: "post-channel-a", liked: false },
    });
  });

  it("does not restore a previous channel when its pending like completes", async () => {
    let finish!: (result: {
      post_id: string;
      like_count: number;
      liked_by_member: boolean;
    }) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    mocks.like.mockReturnValue(pending);
    mocks.access.mockResolvedValue(access("channel-b"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Like post" }));
    await waitFor(() => expect(mocks.like).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("combobox", { name: "Channel" }), {
      target: { value: "channel-b" },
    });
    expect(await screen.findByText("Update channel-b")).toBeVisible();
    await act(async () => {
      finish({ post_id: "post-channel-a", like_count: 1, liked_by_member: true });
      await pending;
    });
    expect(screen.getByRole("combobox", { name: "Channel" })).toHaveValue("channel-b");
    expect(screen.getByText("Update channel-b")).toBeVisible();
    expect(screen.queryByText("Update channel-a")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Like post" })).toHaveTextContent("7");
    expect(screen.getByRole("button", { name: "Like post" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

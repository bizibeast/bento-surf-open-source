import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  like: vi.fn(),
  comment: vi.fn(),
  preferences: vi.fn(),
  read: vi.fn(),
  moderate: vi.fn(),
  tools: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("@/lib/commerce.functions", () => ({
  createCommerceCommunityPost: mocks.post,
  setCommerceCommunityPostLike: mocks.like,
  createCommerceCommunityComment: mocks.comment,
  saveCommerceCommunityPreferences: mocks.preferences,
  markCommerceCommunityNotificationsRead: mocks.read,
  moderateCommerceCommunityContent: mocks.moderate,
}));
vi.mock("@/lib/webmcp", () => ({
  useWebMcpTools: mocks.tools,
  requireWebMcpUserConfirmation: mocks.confirm,
  webMcpResult: (text: string, value: unknown) => ({ text, value }),
}));
vi.mock("@/lib/booking.functions", () => ({ getAvailableCommerceBookingSlots: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { CommunityPortal } from "./CommunityMemberPortal";

type Props = ComponentProps<typeof CommunityPortal>;
const general = {
  id: "general",
  name: "General",
  description: "For everyone",
  posting_mode: "members" as const,
  archived_at: null,
  product_id: "community",
  creator_id: "creator",
  position: 0,
  created_at: "2026-12-01",
  updated_at: "2026-12-01",
};
const announcements = {
  ...general,
  id: "announcements",
  name: "Announcements",
  posting_mode: "creator" as const,
};
function props(overrides: Partial<Props> = {}): Props {
  return {
    product: {
      id: "community",
      title: "Makers",
      kind: "membership",
      settings: { allowMemberPosts: true, rules: "Be kind" },
    } as Props["product"],
    posts: [
      {
        id: "post",
        author_name: "Long Member Name",
        author_kind: "member",
        body: "A member conversation",
        is_pinned: false,
        created_at: "2026-12-01",
        resources: [{ label: "Guide", url: "https://example.com/guide" }],
      },
    ],
    comments: [],
    notifications: [],
    grant: {
      id: "grant",
      buyer_email: "purchase@example.com",
      member_name: "Maya",
      community_notifications_enabled: true,
    },
    token: "private-token",
    onPost: vi.fn(),
    onComment: vi.fn(),
    onPreferences: vi.fn(),
    onNotificationsRead: vi.fn(),
    onModerated: vi.fn(),
    ...overrides,
  };
}
function mount(input = props()) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <CommunityPortal {...input} />
    </QueryClientProvider>,
  );
  return {
    ...view,
    update: (next: Props) =>
      view.rerender(
        <QueryClientProvider client={client}>
          <CommunityPortal {...next} />
        </QueryClientProvider>,
      ),
  };
}
function tool(name: string) {
  return mocks.tools.mock.calls.at(-1)![0].find((item: { name: string }) => item.name === name);
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.like.mockReset();
  mocks.confirm.mockResolvedValue(undefined);
});

describe("community update likes and comment actions", () => {
  function InteractivePortal({ input }: { input: Props }) {
    const [posts, setPosts] = useState(input.posts);
    return (
      <CommunityPortal
        {...input}
        posts={posts}
        onLiked={(result) =>
          setPosts((current) =>
            current.map((post) =>
              post.id === result.post_id
                ? {
                    ...post,
                    like_count: result.like_count,
                    liked_by_member: result.liked_by_member,
                  }
                : post,
            ),
          )
        }
      />
    );
  }

  it("likes and unlikes using the desired state, shows counts and supports keyboard activation", async () => {
    const user = userEvent.setup();
    mocks.like
      .mockResolvedValueOnce({ post_id: "post", like_count: 1, liked_by_member: true })
      .mockResolvedValueOnce({ post_id: "post", like_count: 0, liked_by_member: false });
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <InteractivePortal input={props()} />
      </QueryClientProvider>,
    );
    const like = screen.getByRole("button", { name: "Like post" });
    expect(like).toHaveTextContent("0");
    expect(like).toHaveAccessibleDescription("0 likes");
    expect(like).toHaveAttribute("aria-pressed", "false");
    like.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(like).toHaveAttribute("aria-pressed", "true"));
    expect(like).toHaveTextContent("1");
    expect(like).toHaveAccessibleDescription("1 like");
    expect(mocks.like).toHaveBeenNthCalledWith(1, {
      data: { token: "private-token", postId: "post", liked: true },
    });
    await user.click(like);
    await waitFor(() => expect(like).toHaveAttribute("aria-pressed", "false"));
    expect(like).toHaveTextContent("0");
    expect(mocks.like).toHaveBeenNthCalledWith(2, {
      data: { token: "private-token", postId: "post", liked: false },
    });
  });

  it("disables a pending like and reports failure without changing its count or selection", async () => {
    let reject!: (error: Error) => void;
    mocks.like.mockReturnValue(
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
    );
    mount();
    const like = screen.getByRole("button", { name: "Like post" });
    fireEvent.click(like);
    await waitFor(() => expect(like).toBeDisabled());
    fireEvent.click(like);
    expect(mocks.like).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new Error("The update is no longer available."));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The update is no longer available.",
    );
    expect(like).toBeEnabled();
    expect(like).toHaveAttribute("aria-pressed", "false");
    expect(like).toHaveTextContent("0");
  });

  it("does not present the loaded comment window as a total comment count", () => {
    mount(
      props({
        comments: [
          {
            id: "comment",
            post_id: "post",
            author_kind: "member",
            author_name: "Member",
            body: "One loaded comment",
            created_at: "2026-12-03",
          },
        ],
      }),
    );
    expect(screen.getByRole("button", { name: "Comment on post" })).toHaveTextContent(/^Comment$/);
  });

  it("focuses the matching comment form from a clear action even in creator-only channels", async () => {
    const user = userEvent.setup();
    mount(props({ channels: [announcements], activeChannelId: "announcements" }));
    expect(screen.queryByRole("textbox", { name: "Write a post" })).not.toBeInTheDocument();
    const action = screen.getByRole("button", { name: "Comment on post" });
    action.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("textbox", { name: "Write a comment" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Like post" })).toBeEnabled();
  });
});

describe("community member feed and settings", () => {
  it("places the composer before posts in the same feed column and retains resources", () => {
    const { container } = mount();
    expect(screen.getByRole("tab", { name: "Feed" })).toHaveAttribute("aria-selected", "true");
    const feed = screen.getByRole("tabpanel", { name: "Feed" });
    const composer = within(feed).getByRole("textbox", { name: "Write a post" });
    const article = within(feed).getByRole("article");
    expect(
      composer.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(composer.closest("[data-community-feed-column]")).toBe(
      article.closest("[data-community-feed-column]"),
    );
    expect(container.querySelector("[data-community-feed-column]")).toHaveClass("min-w-0");
    expect(screen.getByRole("link", { name: "Guide" })).toHaveAttribute(
      "href",
      "https://example.com/guide",
    );
    expect(screen.queryByLabelText("Display name")).not.toBeInTheDocument();
  });

  it("shows a usable empty feed and Settings when no channels are available", async () => {
    mount(props({ channels: [], activeChannelId: null, posts: [] }));
    expect(screen.queryByRole("textbox", { name: "Write a post" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Post" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Channel" })).not.toBeInTheDocument();
    expect(screen.getByText("No channels are available yet")).toBeVisible();
    await expect(
      tool("bento_create_customer_community_post").execute(
        { body: "Attempt" },
        { signal: new AbortController().signal },
      ),
    ).rejects.toThrow(/read-only/);
    expect(mocks.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByLabelText("Display name")).toBeEnabled();
    expect(screen.getByLabelText("Purchase email")).toHaveValue("purchase@example.com");
    expect(screen.getByRole("button", { name: "Save preferences" })).toBeEnabled();
  });

  it("keeps drafts across tabs and saves display name, avatar removal and email updates without editing purchase email", async () => {
    const onPreferences = vi.fn();
    mocks.preferences.mockResolvedValue({
      member_name: "New name",
      community_notifications_enabled: false,
      member_avatar_url: null,
    });
    mount(
      props({
        grant: { ...props().grant, member_avatar_url: "https://cdn.example.com/avatar.png" },
        onPreferences,
      }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Write a post" }), {
      target: { value: "Draft" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByLabelText("Purchase email")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Purchase email")).toHaveValue("purchase@example.com");
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "New name" } });
    fireEvent.click(screen.getByLabelText("Email me creator updates"));
    fireEvent.click(screen.getByRole("button", { name: "Remove profile picture" }));
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(onPreferences).toHaveBeenCalledWith("New name", false, null));
    expect(mocks.preferences).toHaveBeenCalledWith({
      data: {
        token: "private-token",
        displayName: "New name",
        notificationsEnabled: false,
        avatarUrl: null,
      },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Feed" }));
    expect(screen.getByRole("textbox", { name: "Write a post" })).toHaveValue("Draft");
  });

  it("uses the selected channel for posting and exposes channel navigation", async () => {
    const onChannelChange = vi.fn();
    mocks.post.mockResolvedValue(props().posts[0]);
    mount(
      props({ channels: [general, announcements], activeChannelId: "general", onChannelChange }),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Channel" }), {
      target: { value: "announcements" },
    });
    expect(onChannelChange).toHaveBeenCalledWith("announcements");
    fireEvent.change(screen.getByRole("textbox", { name: "Write a post" }), {
      target: { value: "Hello" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith({
        data: { token: "private-token", body: "Hello", channelId: "general" },
      }),
    );
  });

  it("keeps drafts attached to their channel and preserves unsaved Settings on channel refresh", () => {
    const other = { ...general, id: "projects", name: "Projects" };
    const initial = props({ channels: [general, other], activeChannelId: "general" });
    const view = mount(initial);
    fireEvent.change(screen.getByRole("textbox", { name: "Write a post" }), {
      target: { value: "General draft" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Unsaved name" } });
    view.update({ ...initial, activeChannelId: "projects", posts: [] });
    expect(screen.getByLabelText("Display name")).toHaveValue("Unsaved name");
    fireEvent.click(screen.getByRole("tab", { name: "Feed" }));
    expect(screen.getByRole("textbox", { name: "Write a post" })).toHaveValue("");
    fireEvent.change(screen.getByRole("textbox", { name: "Write a post" }), {
      target: { value: "Projects draft" },
    });
    view.update(initial);
    expect(screen.getByRole("textbox", { name: "Write a post" })).toHaveValue("General draft");
  });

  it("does not clear a different channel's draft when an earlier post finishes", async () => {
    const initial = props({
      channels: [general, { ...general, id: "projects", name: "Projects" }],
      activeChannelId: "general",
    });
    let finish!: (value: Props["posts"][number]) => void;
    mocks.post.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = mount(initial);
    fireEvent.change(screen.getByRole("textbox", { name: "Write a post" }), {
      target: { value: "General post" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    view.update({ ...initial, activeChannelId: "projects", posts: [] });
    fireEvent.change(screen.getByRole("textbox", { name: "Write a post" }), {
      target: { value: "Projects draft" },
    });
    await act(async () => {
      finish(initial.posts[0]);
    });
    await waitFor(() => expect(initial.onPost).toHaveBeenCalled());
    expect(screen.getByRole("textbox", { name: "Write a post" })).toHaveValue("Projects draft");
  });

  it("allows comments but prevents member posts and WebMCP publishing in creator-only channels", async () => {
    mount(props({ channels: [announcements], activeChannelId: "announcements" }));
    expect(screen.queryByRole("textbox", { name: "Write a post" })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Write a comment…")).toBeEnabled();
    await expect(
      tool("bento_create_customer_community_post").execute(
        { body: "Attempt" },
        { signal: new AbortController().signal },
      ),
    ).rejects.toThrow(/read-only/);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("applies the first visible channel's posting policy when no explicit selection is supplied", async () => {
    mount(props({ channels: [{ ...general, archived_at: "2026-12-02" }, announcements] }));
    expect(screen.getByRole("combobox", { name: "Channel" })).toHaveValue("announcements");
    expect(screen.queryByRole("textbox", { name: "Write a post" })).not.toBeInTheDocument();
    await expect(
      tool("bento_create_customer_community_post").execute(
        { body: "Attempt" },
        { signal: new AbortController().signal },
      ),
    ).rejects.toThrow(/read-only/);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("does not permit posting or comments in an archived channel", async () => {
    mount(
      props({ channels: [{ ...general, archived_at: "2026-12-02" }], activeChannelId: "general" }),
    );
    expect(screen.queryByRole("textbox", { name: "Write a post" })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Write a comment…")).not.toBeInTheDocument();
    await expect(
      tool("bento_create_customer_community_comment").execute(
        { postId: "post", body: "Attempt" },
        { signal: new AbortController().signal },
      ),
    ).rejects.toThrow(/archived/);
    expect(mocks.comment).not.toHaveBeenCalled();
  });

  it("uploads an image through the narrow member endpoint and saves its returned URL", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ avatarUrl: "https://cdn.example.com/member.webp" }),
    });
    vi.stubGlobal("fetch", fetcher);
    mocks.preferences.mockResolvedValue({
      member_name: "Maya",
      community_notifications_enabled: true,
      member_avatar_url: "https://cdn.example.com/member.webp",
    });
    mount();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    const file = new File(["image"], "avatar.webp", { type: "image/webp" });
    fireEvent.change(screen.getByLabelText("Upload profile picture"), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Your profile picture" })).toHaveAttribute(
        "src",
        "https://cdn.example.com/member.webp",
      ),
    );
    expect(fetcher).toHaveBeenCalledWith(
      "/api/community/avatar",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: file,
        headers: {
          "Content-Type": "image/webp",
          "x-bento-community-token": "private-token",
          "x-bento-file-extension": "webp",
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() =>
      expect(mocks.preferences).toHaveBeenCalledWith({
        data: expect.objectContaining({ avatarUrl: "https://cdn.example.com/member.webp" }),
      }),
    );
  });

  it("reports failed uploads without replacing the current picture", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({ ok: false, json: async () => ({ error: "Storage limit reached" }) }),
    );
    mount(
      props({
        grant: { ...props().grant, member_avatar_url: "https://cdn.example.com/current.png" },
      }),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("Upload profile picture"), {
      target: { files: [new File(["image"], "avatar.png", { type: "image/png" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Storage limit reached");
    expect(screen.getByRole("img", { name: "Your profile picture" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/current.png",
    );
  });

  it.each([
    new File(["image"], "avatar.svg", { type: "image/svg+xml" }),
    new File([new Uint8Array(1024 * 1024 + 1)], "large.png", { type: "image/png" }),
  ])("rejects unsupported or oversized files before upload", async (file) => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    mount();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("Upload profile picture"), {
      target: { files: [file] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/PNG, JPEG or WebP|1 MiB/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preserves WebMCP approval and cancellation before mutation", async () => {
    mount();
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      tool("bento_create_customer_community_post").execute(
        { body: "Hello" },
        { signal: aborted.signal },
      ),
    ).rejects.toThrow();
    expect(mocks.confirm).not.toHaveBeenCalled();
    mocks.post.mockResolvedValue(props().posts[0]);
    await act(async () => {
      await tool("bento_create_customer_community_post").execute(
        { body: "Hello" },
        { signal: new AbortController().signal },
      );
    });
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });
});

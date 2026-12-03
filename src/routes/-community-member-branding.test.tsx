import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ data: null as unknown, token: "authorized-private-token" }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    ...(options as object),
    useLoaderData: () => state.data,
    useParams: () => ({ token: state.token }),
  }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/commerce.functions", () => ({
  getCommerceAccess: vi.fn(),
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

it.each(["paid_community", "membership"])(
  "shows authorized %s branding, member controls and current Link theme",
  (kind) => {
    state.data = {
      product: {
        id: "community",
        kind,
        title: "The makers community",
        cover_url: "https://cdn.example.com/member-cover.jpg",
        settings: {
          communityAvatarUrl: "https://cdn.example.com/member-avatar.jpg",
          welcomeMessage: "Private welcome",
          rules: "Private member rules",
          allowMemberPosts: true,
        },
      },
      creator: {
        username: "maya",
        display_name: "Maya",
        avatar_url: null,
        theme: "dark",
        accent_color: "rose",
        pattern: "none",
      },
      grant: {
        id: "grant",
        buyer_email: "member@example.com",
        community_role: "member",
        community_notifications_enabled: true,
      },
      posts: [],
      comments: [],
      communityNotifications: [],
      subscription: null,
      serverNow: new Date().toISOString(),
    };
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    expect(
      screen.getByRole("img", { name: "The makers community profile picture" }),
    ).toHaveAttribute("src", "https://cdn.example.com/member-avatar.jpg");
    expect(screen.getByRole("img", { name: "The makers community cover" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/member-cover.jpg",
    );
    expect(screen.getByText("Private welcome")).toBeVisible();
    expect(screen.getByText("Private member rules")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Write a post"), { target: { value: "Hello members" } });
    expect(screen.getByRole("button", { name: /^Post$/ })).toBeEnabled();
    expect(container.querySelector("[data-product-website]")).toHaveAttribute("data-theme", "dark");
  },
);

it("does not show branding or member controls without an authorized access result", () => {
  state.data = null;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Post$/ })).not.toBeInTheDocument();
});

it("renders an email gate for a forwarded community link without member metadata", () => {
  state.data = { requiresCommunityVerification: true };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  expect(screen.getByRole("heading", { name: "Verify your email" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Post$/ })).not.toBeInTheDocument();
  expect(screen.queryByText("Private welcome")).not.toBeInTheDocument();
});

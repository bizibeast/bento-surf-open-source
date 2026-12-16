import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  data: null as unknown,
  token: "private-token-channel-a",
  preferences: null as null | ((name: string, notifications: boolean) => void),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    ...(options as object),
    useLoaderData: () => state.data,
    useParams: () => ({ token: state.token }),
  }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/community/CommunityMemberPortal", () => ({
  CommunityPortal: (props: {
    activeChannelId: string;
    grant: { member_name: string };
    onChannelChange: (id: string) => void;
    onPreferences: (name: string, notifications: boolean) => void;
  }) => (
    <div>
      <span>Channel {props.activeChannelId}</span>
      <span>{props.grant.member_name}</span>
      <button
        onClick={() => {
          state.preferences = props.onPreferences;
        }}
      >
        Begin preferences save
      </button>
      <button onClick={() => props.onChannelChange("channel-b")}>Channel B</button>
      <button onClick={() => state.preferences?.("Updated name", false)}>
        Finish preferences save
      </button>
    </div>
  ),
}));
vi.mock("@/lib/commerce.functions", () => ({
  getCommerceAccess: vi.fn(),
  cancelCommerceBooking: vi.fn(),
  createCommerceBooking: vi.fn(),
  setCommerceCourseLessonProgress: vi.fn(),
}));
vi.mock("@/lib/booking.functions", () => ({ getAvailableCommerceBookingSlots: vi.fn() }));
vi.mock("@/lib/webmcp", () => ({
  useWebMcpTools: vi.fn(),
  webMcpResult: vi.fn(),
  requireWebMcpUserConfirmation: vi.fn(),
}));
import { getCommerceAccess } from "@/lib/commerce.functions";
import { Route } from "./access.$token";
const Page = (Route as unknown as { component: ComponentType }).component;
const access = (channel: string) => ({
  product: { id: "community", kind: "paid_community", title: "Private community", settings: {} },
  creator: { username: "owner", display_name: "Owner", avatar_url: null, theme: "dark" },
  grant: { id: "grant", buyer_email: "member@example.test", member_name: "Member" },
  posts: [],
  comments: [],
  communityNotifications: [],
  subscription: null,
  selectedCommunityChannelId: channel,
  communityChannels: [],
  serverNow: new Date().toISOString(),
});

it("keeps the current channel when an older preference save completes", async () => {
  state.data = access("channel-a");
  vi.mocked(getCommerceAccess).mockResolvedValue(access("channel-b") as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Begin preferences save" }));
  fireEvent.click(screen.getByRole("button", { name: "Channel B" }));
  await waitFor(() => expect(screen.getByText("Channel channel-b")).toBeVisible());
  fireEvent.click(screen.getByRole("button", { name: "Finish preferences save" }));
  expect(screen.getByText("Channel channel-b")).toBeVisible();
  expect(screen.getByText("Updated name")).toBeVisible();
});

it("clears the old member space immediately when navigating to a different unverified link", () => {
  state.token = "private-token-channel-a";
  state.data = access("channel-a");
  const client = new QueryClient();
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  state.token = "forwarded-token-channel-b";
  state.data = { requiresCommunityVerification: true };
  rerender(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  expect(screen.getByRole("heading", { name: "Verify your email" })).toBeVisible();
  expect(screen.queryByText("Private community")).not.toBeInTheDocument();
});

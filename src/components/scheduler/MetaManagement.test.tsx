import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { manageMetaPosts } from "@/lib/meta-discover.functions";
import PublishedMetaPosts, { MetaManagement } from "./MetaManagement";
vi.mock("@/lib/meta-discover.functions", () => ({
  manageMetaPosts: vi.fn(),
  schedulerMetaAccounts: async () => [
    { id: "p", provider: "facebook", provider_display_name: "Sample Page" },
    { id: "t", provider: "threads", provider_display_name: "Sample Threads" },
  ],
  listThreadsTrends: vi.fn(),
}));
it("requires a second confirmation for a carousel and leaves other networks alone", async () => {
  const api = vi.mocked(manageMetaPosts);
  api
    .mockResolvedValueOnce([
      {
        id: "1",
        text: "Example",
        date: null,
        url: null,
        author: null,
        carousel: true,
        hidden: false,
        canModerate: false,
      },
    ])
    .mockResolvedValue([]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MetaManagement platform="Instagram" name="Sample" connectionId="selected" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText("Manage published Instagram posts"));
  fireEvent.click(screen.getByText("Load my posts"));
  fireEvent.click(await screen.findByText("Delete from Instagram"));
  expect(screen.getByText(/entire carousel/)).toBeTruthy();
  fireEvent.click(screen.getByText("Cancel"));
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Delete from Instagram"));
  fireEvent.click(screen.getByText("Permanently delete"));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      data: {
        platform: "Instagram",
        connectionId: "selected",
        op: { action: "delete", postId: "1", confirmed: true },
      },
    }),
  );
  await screen.findByText("No eligible posts returned.");
});

vi.mock("@/lib/social-oauth.functions", () => ({ beginSocialConnection: vi.fn() }));
it("switches published accounts without carrying a pending deletion across networks", async () => {
  const api = vi.mocked(manageMetaPosts);
  api.mockReset().mockResolvedValueOnce([
    {
      id: "1",
      text: "Sample image",
      author: null,
      date: null,
      url: null,
      carousel: false,
      hidden: false,
      canModerate: false,
    },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PublishedMetaPosts />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText("Manage published Instagram posts"));
  fireEvent.click(screen.getByText("Load my posts"));
  fireEvent.click(await screen.findByText("Delete from Instagram"));
  fireEvent.click(screen.getByRole("button", { name: "Threads" }));
  expect(screen.queryByText("Permanently delete")).toBeNull();
  expect(screen.getByText("Manage published Threads posts")).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(1);
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@/lib/mcp-publishing-permissions.functions", () => ({
  getMyMcpPublishingPermissions: mocks.get,
  setMyMcpPublishingPermissions: mocks.set,
}));
import { McpPublishingPermissions } from "./McpPublishingPermissions";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ mode: "ask" });
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <McpPublishingPermissions />
    </QueryClientProvider>,
  );
}
it("requires an explicit save to enable always allow and supports switching back", async () => {
  mocks.set.mockImplementation(async ({ data }) => data);
  mount();
  await screen.findByText("Saved: Ask each time");
  fireEvent.change(screen.getByLabelText("Scheduling and publishing"), {
    target: { value: "always_allow" },
  });
  expect(mocks.set).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
  await screen.findByText("Saved: Always allow");
  expect(mocks.set).toHaveBeenLastCalledWith({ data: { mode: "always_allow" } });
  fireEvent.change(screen.getByLabelText("Scheduling and publishing"), {
    target: { value: "ask" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
  await screen.findByText("Saved: Ask each time");
});
it("preserves the saved setting when saving fails", async () => {
  mocks.set.mockRejectedValue(new Error("offline"));
  mount();
  await screen.findByText("Saved: Ask each time");
  fireEvent.change(screen.getByLabelText("Scheduling and publishing"), {
    target: { value: "always_allow" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save permission" })).toBeEnabled(),
  );
  expect(screen.getByText("Saved: Ask each time")).toBeVisible();
});

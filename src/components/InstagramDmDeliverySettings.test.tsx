import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ set: vi.fn(async () => ({ hourlyLimit: 30 })) }));
vi.mock("@/lib/instagram-auto-dm.functions", () => ({ setInstagramDmHourlyLimit: api.set }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { InstagramDmDeliverySettings } from "./InstagramDmDeliverySettings";
afterEach(() => vi.clearAllMocks());

it("shows remaining capacity and queued messages, and saves for the selected account", async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <InstagramDmDeliverySettings
        connectionId="11111111-1111-4111-8111-111111111111"
        status={{ hourlyLimit: 20, usedThisHour: 20, queued: 24, nextAttemptAt: null }}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByText(/20 of 20 used.*24 queued/)).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Messages will resume as capacity becomes available.",
  );
  const input = screen.getByRole("spinbutton", { name: "Maximum automated messages per hour" });
  fireEvent.change(input, { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save limit" }));
  await waitFor(() =>
    expect(api.set).toHaveBeenCalledExactlyOnceWith({
      data: { connectionId: "11111111-1111-4111-8111-111111111111", hourlyLimit: 30 },
    }),
  );
  client.clear();
});

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MetaDiscover } from "./MetaDiscover";
import { lookupMetaPosts } from "@/lib/meta-discover.functions";
vi.mock("@/lib/social-oauth.functions", () => ({ beginSocialConnection: vi.fn() }));
vi.mock("@/lib/meta-discover.functions", () => ({
  metaDiscoverAccounts: async () => [{ id: "page", name: "Test Page" }],
  lookupMetaPosts: vi.fn(),
}));
function Example() {
  const [query, setQuery] = useState("");
  return (
    <>
      <input
        aria-label="Search Discover"
        form="discover-live-search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <MetaDiscover platform="Threads" query={query} />
    </>
  );
}
it("fetches only on submit and clears the previous result when the keyword changes", async () => {
  vi.mocked(lookupMetaPosts).mockResolvedValue([
    {
      url: "https://www.threads.com/@example/post/123",
      text: "Public post",
      media: [],
      mediaType: "text",
      poster: null,
      author: null,
      avatar: null,
      date: null,
      likes: null,
      comments: 2,
    },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Example />
    </QueryClientProvider>,
  );
  const input = await screen.findByLabelText("Search Discover");
  fireEvent.change(input, { target: { value: "software" } });
  expect(lookupMetaPosts).not.toHaveBeenCalled();
  expect(screen.queryByText(/manage published|delet|moderation/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Search Threads" }));
  await screen.findByText("Public post");
  expect(lookupMetaPosts).toHaveBeenCalledWith({
    data: { platform: "Threads", topic: "software", connectionId: "page" },
  });
  expect(screen.queryByText("0 likes")).toBeNull();
  fireEvent.change(input, { target: { value: "design" } });
  await waitFor(() => expect(screen.queryByText("Public post")).toBeNull());
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CommunityBrandingEditor } from "./CommunityBrandingEditor";
import { saveCommunityBranding } from "@/lib/community.functions";

vi.mock("@/lib/community.functions", () => ({ saveCommunityBranding: vi.fn() }));
vi.mock("@/components/blocks/FileDropzone", () => ({
  FileDropzone: ({
    label,
    value,
    disabled,
    onChange,
    onUploadStateChange,
  }: {
    label: string;
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
    onUploadStateChange?: (value: boolean) => void;
  }) => (
    <label>
      {label}
      <input
        aria-label={label}
        disabled={disabled}
        value={value || ""}
        onChange={(event) => onChange(event.target.value)}
      />
      <button type="button" onClick={() => onUploadStateChange?.(true)}>
        Start {label} upload
      </button>
      <button type="button" onClick={() => onUploadStateChange?.(false)}>
        Finish {label} upload
      </button>
    </label>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const product = {
  id: "22222222-2222-4222-8222-222222222222",
  kind: "paid_community",
  title: "A community",
  cover_url: "https://cdn.example.com/old.jpg",
  updated_at: "2026-11-29T10:00:00Z",
  settings: { welcomeMessage: "", communityAvatarUrl: "https://cdn.example.com/avatar.jpg" },
};
beforeEach(() => {
  vi.mocked(saveCommunityBranding).mockReset();
  vi.mocked(saveCommunityBranding).mockResolvedValue(product as never);
});

it("saves appearance when welcome is empty and resets drafts on selection changes", async () => {
  const onSaved = vi.fn();
  const client = new QueryClient();
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <CommunityBrandingEditor product={product} locked={false} onSaved={onSaved} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("Community profile picture"), {
    target: { value: "https://cdn.example.com/new.jpg" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(saveCommunityBranding).toHaveBeenCalledWith({
    data: {
      productId: product.id,
      communityAvatarUrl: "https://cdn.example.com/new.jpg",
      coverUrl: product.cover_url,
      expectedUpdatedAt: product.updated_at,
    },
  });
  rerender(
    <QueryClientProvider client={client}>
      <CommunityBrandingEditor
        product={{
          ...product,
          id: "33333333-3333-4333-8333-333333333333",
          cover_url: null,
          settings: {},
        }}
        locked={false}
        onSaved={onSaved}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText("Community profile picture")).toHaveValue("");
  expect(screen.getByLabelText("Community cover")).toHaveValue("");
});

it("disables every appearance control for a locked owner", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CommunityBrandingEditor product={product} locked onSaved={vi.fn()} />
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText("Community profile picture")).toBeDisabled();
  expect(screen.getByLabelText("Community cover")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save appearance" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  expect(saveCommunityBranding).not.toHaveBeenCalled();
});

it("waits for both image uploads before enabling appearance save", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CommunityBrandingEditor product={product} locked={false} onSaved={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Start Community profile picture upload" }));
  fireEvent.click(screen.getByRole("button", { name: "Start Community cover upload" }));
  expect(screen.getByRole("button", { name: "Save appearance" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Finish Community profile picture upload" }));
  expect(screen.getByRole("button", { name: "Save appearance" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Finish Community cover upload" }));
  expect(screen.getByRole("button", { name: "Save appearance" })).toBeEnabled();
});

function mountEditor() {
  const client = new QueryClient();
  const onSaved = vi.fn();
  const tree = (value: typeof product) => (
    <QueryClientProvider client={client}>
      <CommunityBrandingEditor product={value} locked={false} onSaved={onSaved} />
    </QueryClientProvider>
  );
  const view = render(tree(product));
  return { ...view, refresh: (value: typeof product) => view.rerender(tree(value)) };
}

it("preserves a staged cover across private-experience refreshes and saves against the current version", async () => {
  const view = mountEditor();
  fireEvent.change(screen.getByLabelText("Community cover"), {
    target: { value: "https://cdn.example.com/staged.jpg" },
  });
  const refreshed = {
    ...product,
    updated_at: "2026-11-29T11:00:00Z",
    settings: { ...product.settings, welcomeMessage: "New private welcome" },
  };
  view.refresh(refreshed);
  expect(screen.getByLabelText("Community cover")).toHaveValue(
    "https://cdn.example.com/staged.jpg",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await waitFor(() =>
    expect(saveCommunityBranding).toHaveBeenCalledWith({
      data: expect.objectContaining({
        coverUrl: "https://cdn.example.com/staged.jpg",
        expectedUpdatedAt: refreshed.updated_at,
      }),
    }),
  );
});

it("keeps in-flight uploads active and saving disabled across unrelated server refreshes", () => {
  const view = mountEditor();
  fireEvent.click(screen.getByRole("button", { name: "Start Community cover upload" }));
  view.refresh({
    ...product,
    updated_at: "2026-11-29T11:00:00Z",
    settings: { ...product.settings, welcomeMessage: "New private welcome" },
  });
  expect(screen.getByRole("button", { name: "Save appearance" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Community cover"), {
    target: { value: "https://cdn.example.com/uploaded.jpg" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Finish Community cover upload" }));
  expect(screen.getByLabelText("Community cover")).toHaveValue(
    "https://cdn.example.com/uploaded.jpg",
  );
  expect(screen.getByRole("button", { name: "Save appearance" })).toBeEnabled();
});

it("preserves local images and their old expected version when another editor changes server images", async () => {
  const view = mountEditor();
  fireEvent.change(screen.getByLabelText("Community cover"), {
    target: { value: "https://cdn.example.com/staged.jpg" },
  });
  view.refresh({
    ...product,
    updated_at: "2026-11-29T11:00:00Z",
    cover_url: "https://cdn.example.com/remote.jpg",
  });
  expect(screen.getByLabelText("Community cover")).toHaveValue(
    "https://cdn.example.com/staged.jpg",
  );
  vi.mocked(saveCommunityBranding).mockRejectedValueOnce(
    new Error("This community changed while you were editing"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await waitFor(() =>
    expect(saveCommunityBranding).toHaveBeenCalledWith({
      data: expect.objectContaining({
        coverUrl: "https://cdn.example.com/staged.jpg",
        expectedUpdatedAt: product.updated_at,
      }),
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save appearance" })).toBeEnabled(),
  );
  expect(screen.getByLabelText("Community cover")).toHaveValue(
    "https://cdn.example.com/staged.jpg",
  );
});

it("refreshes clean image fields and version when server branding changes", async () => {
  const view = mountEditor();
  const refreshed = {
    ...product,
    updated_at: "2026-11-29T11:00:00Z",
    cover_url: "https://cdn.example.com/remote.jpg",
    settings: {
      ...product.settings,
      communityAvatarUrl: "https://cdn.example.com/remote-avatar.jpg",
    },
  };
  view.refresh(refreshed);
  expect(screen.getByLabelText("Community cover")).toHaveValue(refreshed.cover_url);
  expect(screen.getByLabelText("Community profile picture")).toHaveValue(
    refreshed.settings.communityAvatarUrl,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await waitFor(() =>
    expect(saveCommunityBranding).toHaveBeenCalledWith({
      data: expect.objectContaining({
        coverUrl: refreshed.cover_url,
        communityAvatarUrl: refreshed.settings.communityAvatarUrl,
        expectedUpdatedAt: refreshed.updated_at,
      }),
    }),
  );
});

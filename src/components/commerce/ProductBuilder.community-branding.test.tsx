import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProductBuilder } from "./ProductBuilder";
import { updateCommerceProduct } from "@/lib/commerce.functions";
vi.mock("@/lib/commerce.functions", () => ({
  createCommerceProduct: vi.fn(),
  updateCommerceProduct: vi.fn().mockResolvedValue({ id: "community" }),
}));
vi.mock("@/components/commerce/ProductWebsiteEditor", () => ({ ProductWebsiteEditor: () => null }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
vi.mock("@/components/blocks/FileDropzone", () => ({
  FileDropzone: ({
    label,
    value,
    onChange,
    onUploadStateChange,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    onUploadStateChange?: (uploading: boolean) => void;
  }) => (
    <label>
      {label}
      <input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
      <button type="button" onClick={() => onUploadStateChange?.(true)}>
        Start {label} upload
      </button>
      <button type="button" onClick={() => onUploadStateChange?.(false)}>
        Finish {label} upload
      </button>
    </label>
  ),
}));

it.each(["paid_community", "membership"] as const)(
  "edits both identity images in the shared %s builder without losing settings",
  async (kind) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProductBuilder
          open
          kind={kind}
          product={{
            id: "community",
            updated_at: "2026-11-29T10:00:00Z",
            kind,
            title: "Makers club",
            description: "Learn together",
            subtitle: "",
            status: "draft",
            slug: "makers",
            public_slug: "makers",
            cover_url: "https://cdn.example.com/old.jpg",
            pricing_type: "free",
            price_amount: 0,
            currency: "usd",
            billing_interval: null,
            cta_label: "Join",
            inventory_limit: null,
            sales_count: 0,
            noindex: true,
            settings: {
              rules: "Keep this rule",
              allowMemberPosts: false,
              communityAvatarUrl: "https://cdn.example.com/avatar.jpg",
            },
          }}
          products={[]}
          paymentProvider={null}
          defaultCurrency="usd"
          defaultCurrencyLoading={false}
          onOpenChange={vi.fn()}
          onSaved={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText("Community profile picture")).toHaveValue(
      "https://cdn.example.com/avatar.jpg",
    );
    fireEvent.change(screen.getByLabelText("Community profile picture"), {
      target: { value: "https://cdn.example.com/new.jpg" },
    });
    fireEvent.change(screen.getByLabelText("Community cover"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Start Community profile picture upload" }));
    const next = screen.getByRole("button", { name: "Next" });
    expect(next).toBeDisabled();
    fireEvent.submit(next.closest("form")!);
    expect(screen.getByLabelText("Community profile picture")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Finish Community profile picture upload" }),
    );
    for (let step = 0; step < 3; step += 1)
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(updateCommerceProduct).toHaveBeenCalledWith({
        data: {
          id: "community",
          expectedUpdatedAt: "2026-11-29T10:00:00Z",
          product: expect.objectContaining({
            kind,
            cover_url: null,
            settings: expect.objectContaining({
              communityAvatarUrl: "https://cdn.example.com/new.jpg",
              rules: "Keep this rule",
              allowMemberPosts: false,
            }),
          }),
        },
      }),
    );
  },
);

it("keeps the opening community version when a refreshed prop arrives over an unsaved draft", async () => {
  vi.mocked(updateCommerceProduct).mockClear();
  const product = {
    id: "versioned-community",
    kind: "paid_community" as const,
    title: "Makers",
    subtitle: "",
    description: "Learn together",
    status: "draft" as const,
    slug: "makers",
    public_slug: "makers",
    cover_url: null,
    pricing_type: "free" as const,
    price_amount: 0,
    currency: "usd",
    billing_interval: null,
    cta_label: "Join",
    inventory_limit: null,
    sales_count: 0,
    noindex: true,
    updated_at: "2026-11-29T10:00:00Z",
    settings: { welcomeMessage: "Welcome", communityAvatarUrl: "https://cdn.example.com/old.jpg" },
  };
  const client = new QueryClient();
  const props = {
    open: true,
    kind: "paid_community" as const,
    products: [],
    paymentProvider: null,
    defaultCurrency: "usd" as const,
    defaultCurrencyLoading: false,
    onOpenChange: vi.fn(),
    onSaved: vi.fn(),
  };
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <ProductBuilder {...props} product={product} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("Community profile picture"), {
    target: { value: "https://cdn.example.com/local-draft.jpg" },
  });
  rerender(
    <QueryClientProvider client={client}>
      <ProductBuilder
        {...props}
        product={{
          ...product,
          updated_at: "2026-11-29T11:00:00Z",
          settings: {
            ...product.settings,
            communityAvatarUrl: "https://cdn.example.com/remote.jpg",
          },
        }}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText("Community profile picture")).toHaveValue(
    "https://cdn.example.com/local-draft.jpg",
  );
  for (let step = 0; step < 3; step += 1)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() =>
    expect(updateCommerceProduct).toHaveBeenCalledWith({
      data: {
        id: product.id,
        expectedUpdatedAt: product.updated_at,
        product: expect.objectContaining({
          settings: expect.objectContaining({
            communityAvatarUrl: "https://cdn.example.com/local-draft.jpg",
          }),
        }),
      },
    }),
  );
});

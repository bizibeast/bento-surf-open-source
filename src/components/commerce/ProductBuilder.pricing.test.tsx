import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductBuilder, type ProductDraft } from "./ProductBuilder";
import { createCommerceProduct, updateCommerceProduct } from "@/lib/commerce.functions";
import type { CommerceProductRecord } from "@/lib/commerce";
vi.mock("@/lib/commerce.functions", () => ({
  createCommerceProduct: vi.fn(),
  updateCommerceProduct: vi.fn(),
}));
vi.mock("@/components/blocks/FileDropzone", () => ({ FileDropzone: () => null }));
vi.mock("@/components/commerce/ProductWebsiteEditor", () => ({ ProductWebsiteEditor: () => null }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
function pricing(kind: "priority_dm" | "bundle" | "course") {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProductBuilder
        kind={kind}
        open
        products={[]}
        paymentProvider={null}
        defaultCurrency="usd"
        defaultCurrencyLoading={false}
        onOpenChange={() => {}}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  if (kind === "course") {
    fireEvent.click(screen.getByRole("button", { name: "Add a lesson link" }));
    fireEvent.change(screen.getByPlaceholderText("Lesson title"), { target: { value: "Welcome" } });
    fireEvent.change(screen.getByLabelText("Lesson resource URL"), {
      target: { value: "https://example.com/video" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  return screen.getByRole("combobox", { name: "Pricing" });
}
it.each(["priority_dm", "bundle"] as const)(
  "offers fixed and buyer-chosen one-time pricing for %s",
  (kind) => {
    const selector = pricing(kind);
    expect(within(selector).getByRole("option", { name: "One-time" })).toBeInTheDocument();
    expect(within(selector).getByRole("option", { name: "Pay what you want" })).toBeInTheDocument();
    expect(within(selector).queryByRole("option", { name: "Free" })).not.toBeInTheDocument();
    expect(within(selector).queryByRole("option", { name: "Recurring" })).not.toBeInTheDocument();
  },
);
it("keeps free and recurring pricing available for courses", () => {
  const selector = pricing("course");
  expect(within(selector).getByRole("option", { name: "Free" })).toBeInTheDocument();
  expect(within(selector).getByRole("option", { name: "Recurring" })).toBeInTheDocument();
});

const savedProduct: CommerceProductRecord = {
  id: "custom-product",
  kind: "custom_product",
  status: "draft",
  title: "A custom offer",
  description: "Something worth buying",
  subtitle: "",
  slug: "custom-offer",
  public_slug: "custom-offer",
  cover_url: null,
  pricing_type: "one_time",
  price_amount: 500,
  currency: "eur",
  billing_interval: null,
  cta_label: "Buy now",
  inventory_limit: null,
  sales_count: 0,
  noindex: true,
  settings: {
    fulfillmentInstructions: "Keep this setting",
    payWhatYouWant: { minimumAmount: 500, maximumAmount: 2500 },
  },
};

beforeEach(() => {
  vi.mocked(createCommerceProduct)
    .mockReset()
    .mockResolvedValue({ product: savedProduct } as never);
  vi.mocked(updateCommerceProduct)
    .mockReset()
    .mockResolvedValue(savedProduct as never);
});

function buyerChosenPricing(product?: CommerceProductRecord) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProductBuilder
        kind="custom_product"
        product={product}
        open
        products={[]}
        paymentProvider="stripe"
        defaultCurrency="usd"
        defaultCurrencyLoading={false}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "A custom offer" } });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "Something worth buying" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  if (!product) {
    fireEvent.change(screen.getByRole("combobox", { name: "Pricing" }), {
      target: { value: "pay_what_you_want" },
    });
  }
}

function finishPricing(edit = false) {
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: edit ? "Save changes" : "Create product" }));
}

it("creates buyer-chosen pricing with currency, minimum and optional maximum", async () => {
  buyerChosenPricing();
  expect(screen.queryByRole("spinbutton", { name: "Price" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Maximum amount (optional)")).toHaveValue(null);
  fireEvent.change(screen.getByLabelText("Minimum amount"), { target: { value: "7.25" } });
  fireEvent.change(screen.getByLabelText("Maximum amount (optional)"), { target: { value: "50" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Currency" }), {
    target: { value: "gbp" },
  });
  expect(screen.getByText(/Buyers choose their amount in GBP/)).toBeInTheDocument();
  finishPricing();
  await waitFor(() =>
    expect(createCommerceProduct).toHaveBeenCalledWith({
      data: {
        product: expect.objectContaining({
          pricing_type: "one_time",
          price_amount: 725,
          currency: "gbp",
          billing_interval: null,
          settings: expect.objectContaining({
            payWhatYouWant: { minimumAmount: 725, maximumAmount: 5000 },
          }),
        }),
        addToBento: true,
        pageId: null,
      },
    }),
  );
});

it("restores saved buyer-chosen pricing, preserves it across steps and clears an optional cap", async () => {
  buyerChosenPricing(savedProduct);
  expect(screen.getByRole("combobox", { name: "Pricing" })).toHaveValue("pay_what_you_want");
  expect(screen.getByLabelText("Minimum amount")).toHaveValue(5);
  expect(screen.getByLabelText("Maximum amount (optional)")).toHaveValue(25);
  expect(screen.getByRole("combobox", { name: "Currency" })).toHaveValue("eur");
  fireEvent.change(screen.getByLabelText("Maximum amount (optional)"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
  expect(screen.getByRole("combobox", { name: "Pricing" })).toHaveValue("pay_what_you_want");
  expect(screen.getByLabelText("Maximum amount (optional)")).toHaveValue(null);
  finishPricing(true);
  await waitFor(() =>
    expect(updateCommerceProduct).toHaveBeenCalledWith({
      data: {
        id: savedProduct.id,
        product: expect.objectContaining({
          pricing_type: "one_time",
          price_amount: 500,
          settings: expect.objectContaining({
            fulfillmentInstructions: "Keep this setting",
            payWhatYouWant: { minimumAmount: 500, maximumAmount: null },
          }),
        }),
      },
    }),
  );
});

it.each(["one_time", "free", "subscription"])(
  "removes buyer-chosen settings when switching to %s",
  async (mode) => {
    buyerChosenPricing(savedProduct);
    fireEvent.change(screen.getByRole("combobox", { name: "Pricing" }), {
      target: { value: mode },
    });
    expect(screen.queryByLabelText("Minimum amount")).not.toBeInTheDocument();
    finishPricing(true);
    await waitFor(() => expect(updateCommerceProduct).toHaveBeenCalled());
    const { product: saved } = vi.mocked(updateCommerceProduct).mock.calls[0]?.[0]?.data as {
      product: ProductDraft;
    };
    expect(saved.pricing_type).toBe(mode);
    expect(saved.settings).not.toHaveProperty("payWhatYouWant");
    expect(saved.settings.fulfillmentInstructions).toBe("Keep this setting");
    expect(saved.price_amount).toBe(mode === "free" ? 0 : 500);
  },
);

it.each([
  ["", ""],
  ["0", ""],
  ["-1", ""],
  ["10", "9.99"],
  ["10", "0"],
  ["10", "-1"],
  ["1000000", ""],
  ["10", "1000000"],
])("blocks an invalid range: minimum %s, maximum %s", (minimum, maximum) => {
  buyerChosenPricing(savedProduct);
  fireEvent.change(screen.getByLabelText("Minimum amount"), { target: { value: minimum } });
  fireEvent.change(screen.getByLabelText("Maximum amount (optional)"), {
    target: { value: maximum },
  });
  const next = screen.getByRole("button", { name: "Next" });
  expect(next).toBeDisabled();
  expect(screen.getByRole("alert")).toBeInTheDocument();
  fireEvent.submit(next.closest("form")!);
  expect(screen.getByLabelText("Minimum amount")).toBeInTheDocument();
  expect(updateCommerceProduct).not.toHaveBeenCalled();
});

it("allows a maximum equal to the minimum and the supported upper boundary", () => {
  buyerChosenPricing(savedProduct);
  fireEvent.change(screen.getByLabelText("Minimum amount"), { target: { value: "999999.99" } });
  fireEvent.change(screen.getByLabelText("Maximum amount (optional)"), {
    target: { value: "999999.99" },
  });
  expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
});

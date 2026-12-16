import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  createProduct: vi.fn(),
  createCheckout: vi.fn(),
}));
vi.mock("@/lib/secret-crypto.server", () => ({
  encryptServerSecret: vi.fn().mockResolvedValue("encrypted-token"),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("@/lib/commerce-growth.server", () => ({
  persistCommerceCheckoutGrowth: vi.fn(),
  failCommerceCheckoutSession: vi.fn(),
}));
vi.mock("./client.server", () => ({
  getPolarPaymentAccount: vi
    .fn()
    .mockResolvedValue({ id: "connection", provider_account_id: "account", charges_enabled: true }),
  polarClientForAccount: vi.fn().mockResolvedValue({
    products: { create: mocks.createProduct },
    checkouts: { create: mocks.createCheckout },
  }),
}));
import { createPolarCommerceCheckout } from "./checkout.server";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.createProduct.mockResolvedValue({ id: "remote-product" });
  mocks.createCheckout.mockResolvedValue({
    id: "checkout",
    url: "https://checkout.example",
    expiresAt: new Date("2026-12-07T00:00:00Z"),
  });
});

const payWhatYouWantProduct = {
  id: "product",
  creator_id: "creator",
  slug: "offer",
  public_slug: "offer",
  creator_username: "creator",
  kind: "digital_product",
  title: "Digital guide",
  description: "Guide",
  pricing_type: "one_time" as const,
  price_amount: 3500,
  currency: "usd",
  billing_interval: null,
  settings: { payWhatYouWant: { minimumAmount: 1900, maximumAmount: 5000 } },
};

function mockReusableCatalogue() {
  let providerRef: Record<string, unknown> | null = null;
  const sessions: Record<string, unknown>[] = [];
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      update: vi.fn(),
      maybeSingle: vi.fn(async () => ({ data: providerRef })),
      insert: vi.fn(async (row: Record<string, unknown>) => {
        if (table === "commerce_payment_sessions") sessions.push(row);
        return {};
      }),
      upsert: vi.fn(async (row: Record<string, unknown>) => {
        providerRef = row;
        return {};
      }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.update.mockReturnValue(query);
    return query;
  });
  return sessions;
}

it("pins PWYW checkout amounts while concurrent buyers reuse the minimum-price catalogue product", async () => {
  const sessions = mockReusableCatalogue();
  const checkout = (amount: number) =>
    createPolarCommerceCheckout({
      product: { ...payWhatYouWantProduct, price_amount: amount },
      email: `buyer-${amount}@example.com`,
      growth: {} as never,
    });
  await checkout(3500);
  await Promise.all([checkout(4200), checkout(4900)]);
  expect(mocks.createProduct).toHaveBeenCalledTimes(1);
  expect(mocks.createProduct.mock.calls[0][0].prices).toEqual([
    { amountType: "fixed", priceAmount: 1900, priceCurrency: "usd" },
  ]);
  const requests = mocks.createCheckout.mock.calls.map(([body]) => body);
  expect(requests).toHaveLength(3);
  expect(sessions).toHaveLength(3);
  for (const amount of [3500, 4200, 4900]) {
    const email = `buyer-${amount}@example.com`;
    const body = requests.find((request) => request.customerEmail === email);
    expect(sessions).toContainEqual(
      expect.objectContaining({ buyer_email: email, gross_amount: amount }),
    );
    expect(body.prices).toEqual({
      "remote-product": [{ amountType: "fixed", priceAmount: amount, priceCurrency: "usd" }],
    });
    expect(body.products).toEqual(["remote-product"]);
    expect(body.allowDiscountCodes).toBe(false);
    expect(body).not.toHaveProperty("amount");
  }
  for (const row of sessions) {
    expect(row.metadata).toMatchObject({ provider_product_id: "remote-product" });
  }
});

it.each(["one_time", "subscription"] as const)(
  "preserves normal Polar %s catalogue pricing",
  async (pricing_type) => {
    mockReusableCatalogue();
    await createPolarCommerceCheckout({
      product: {
        ...payWhatYouWantProduct,
        settings: {},
        pricing_type,
        billing_interval: pricing_type === "subscription" ? "month" : null,
      },
      email: "buyer@example.com",
      growth: {} as never,
    });
    expect(mocks.createProduct.mock.calls[0][0].prices[0].priceAmount).toBe(3500);
    expect(mocks.createProduct.mock.calls[0][0].recurringInterval).toBe(
      pricing_type === "subscription" ? "month" : null,
    );
    expect(mocks.createCheckout.mock.calls[0][0]).not.toHaveProperty("prices");
    expect(mocks.createCheckout.mock.calls[0][0]).not.toHaveProperty("allowDiscountCodes");
  },
);

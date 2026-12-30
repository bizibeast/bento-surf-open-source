import { beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("./creator-client.server", () => ({
  getDodoCreatorPaymentAccount: vi.fn().mockResolvedValue({
    id: "connection",
    provider_account_id: "business",
    charges_enabled: true,
    webhook_secret_ciphertext: "secret",
  }),
  dodoEnvironmentForAccount: () => "test_mode",
  dodoClientForCreatorAccount: vi.fn().mockResolvedValue({
    products: { create: mocks.createProduct },
    checkoutSessions: { create: mocks.createCheckout },
  }),
}));
import { createDodoCommerceCheckout } from "./checkout.server";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.from.mockImplementation(() => {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null }),
      insert: vi.fn().mockResolvedValue({}),
      upsert: vi.fn().mockResolvedValue({}),
      update: vi.fn(),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.update.mockReturnValue(query);
    return query;
  });
  mocks.createProduct.mockResolvedValue({ product_id: "remote-product" });
  mocks.createCheckout.mockResolvedValue({
    session_id: "remote-checkout",
    checkout_url: "https://checkout.example",
  });
});

describe("Dodo recurring checkout contract", () => {
  it.each([
    ["day", "Day"],
    ["week", "Week"],
    ["month", "Month"],
    ["year", "Year"],
  ] as const)(
    "sends a valid %s cadence and renews beyond the first payment",
    async (interval, remoteInterval) => {
      await createDodoCommerceCheckout({
        product: {
          id: "product",
          creator_id: "creator",
          slug: "offer",
          public_slug: "offer",
          creator_username: "creator",
          kind: "digital_product",
          title: "Digital guide",
          description: "Guide",
          pricing_type: "subscription",
          price_amount: 1900,
          currency: "usd",
          billing_interval: interval,
        },
        email: "buyer@example.com",
        growth: {} as never,
      });
      expect(mocks.createProduct.mock.calls[0][0].price).toMatchObject({
        payment_frequency_count: 1,
        payment_frequency_interval: remoteInterval,
        subscription_period_count: 20,
        subscription_period_interval: "Year",
      });
      expect(mocks.createCheckout.mock.calls[0][0].product_cart[0]).not.toHaveProperty("amount");
    },
  );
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
    createDodoCommerceCheckout({
      product: { ...payWhatYouWantProduct, price_amount: amount },
      email: `buyer-${amount}@example.com`,
      growth: {} as never,
    });
  await checkout(3500);
  await Promise.all([checkout(4200), checkout(4900)]);
  expect(mocks.createProduct).toHaveBeenCalledTimes(1);
  expect(mocks.createProduct.mock.calls[0][0].price).toMatchObject({
    type: "one_time_price",
    price: 1900,
    pay_what_you_want: true,
  });
  const requests = mocks.createCheckout.mock.calls.map(([body]) => body);
  expect(requests).toHaveLength(3);
  expect(sessions).toHaveLength(3);
  for (const amount of [3500, 4200, 4900]) {
    const email = `buyer-${amount}@example.com`;
    const body = requests.find((request) => request.customer.email === email);
    expect(sessions).toContainEqual(
      expect.objectContaining({ buyer_email: email, gross_amount: amount }),
    );
    expect(body.product_cart).toEqual([{ product_id: "remote-product", quantity: 1, amount }]);
    expect(body.feature_flags.allow_discount_code).toBe(false);
  }
  for (const row of sessions) {
    expect(row.metadata).toMatchObject({ provider_product_id: "remote-product" });
  }
});

it("keeps a fixed Dodo one-time product and checkout free of PWYW overrides", async () => {
  mockReusableCatalogue();
  await createDodoCommerceCheckout({
    product: { ...payWhatYouWantProduct, settings: {} },
    email: "buyer@example.com",
    growth: {} as never,
  });
  expect(mocks.createProduct.mock.calls[0][0].price).not.toHaveProperty("pay_what_you_want");
  expect(mocks.createProduct.mock.calls[0][0].price.price).toBe(3500);
  expect(mocks.createCheckout.mock.calls[0][0].product_cart).toEqual([
    { product_id: "remote-product", quantity: 1 },
  ]);
});

it("replaces a fixed Dodo SKU when PWYW is enabled at the same minimum", async () => {
  mockReusableCatalogue();
  await createDodoCommerceCheckout({
    product: { ...payWhatYouWantProduct, price_amount: 1900, settings: {} },
    email: "buyer@example.com",
    growth: {} as never,
  });
  await createDodoCommerceCheckout({
    product: payWhatYouWantProduct,
    email: "buyer@example.com",
    growth: {} as never,
  });
  expect(mocks.createProduct).toHaveBeenCalledTimes(2);
  expect(mocks.createProduct.mock.calls[1][0].price).toMatchObject({
    price: 1900,
    pay_what_you_want: true,
  });
});

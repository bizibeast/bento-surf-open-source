import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ from: vi.fn(), request: vi.fn() }));
vi.mock("@/lib/secret-crypto.server", () => ({
  encryptServerSecret: vi.fn().mockResolvedValue("encrypted-token"),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("@/lib/commerce-growth.server", () => ({
  persistCommerceCheckoutGrowth: vi.fn(),
  failCommerceCheckoutSession: vi.fn(),
}));
vi.mock("./client.server", () => ({
  getCreemPaymentAccount: vi.fn().mockResolvedValue({
    id: "connection",
    provider_account_id: "account",
    charges_enabled: true,
    webhook_secret_ciphertext: "secret",
  }),
  creemApiKeyForAccount: vi.fn().mockResolvedValue("api-key"),
  creemEnvironmentForAccount: () => "test",
  creemRequest: mocks.request,
}));
import {
  createCreemCommerceCheckout,
  validateCreemPayWhatYouWantPublication,
} from "./checkout.server";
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
  mocks.request
    .mockResolvedValueOnce({ id: "remote-product" })
    .mockResolvedValueOnce({ id: "checkout", checkout_url: "https://checkout.example" });
});
it("creates weekly subscriptions using Creem's documented custom cadence", async () => {
  await createCreemCommerceCheckout({
    product: {
      id: "product",
      creator_id: "creator",
      slug: "offer",
      public_slug: "offer",
      creator_username: "creator",
      kind: "digital_product",
      title: "Guide",
      description: "Digital guide",
      pricing_type: "subscription",
      price_amount: 1900,
      currency: "usd",
      billing_interval: "week",
    },
    email: "buyer@example.com",
    growth: {} as never,
  });
  expect(mocks.request.mock.calls[0][2]).toBe("/v1/products");
  expect(mocks.request.mock.calls[0][3].body).toMatchObject({
    billing_type: "recurring",
    billing_period: "custom",
    recurring_interval: "week",
    recurring_interval_count: 1,
  });
  expect(mocks.request.mock.calls[1][3].body).not.toHaveProperty("custom_price");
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
  mocks.request
    .mockReset()
    .mockImplementation(async (_key, _env, path) =>
      path === "/v1/products"
        ? { id: "remote-product" }
        : path.startsWith("/v1/discounts/search")
          ? discountPage([])
          : { id: "checkout", checkout_url: "https://checkout.example" },
    );
  const checkout = (amount: number) =>
    createCreemCommerceCheckout({
      product: { ...payWhatYouWantProduct, price_amount: amount },
      email: `buyer-${amount}@example.com`,
      growth: {} as never,
    });
  await checkout(3500);
  await Promise.all([checkout(4200), checkout(4900)]);
  const productCalls = mocks.request.mock.calls.filter((call) => call[2] === "/v1/products");
  const checkoutCalls = mocks.request.mock.calls.filter((call) => call[2] === "/v1/checkouts");
  expect(productCalls).toHaveLength(1);
  expect(productCalls[0][3].body).toMatchObject({ price: 1900, billing_type: "onetime" });
  const requests = checkoutCalls.map((call) => call[3].body);
  expect(requests).toHaveLength(3);
  expect(sessions).toHaveLength(3);
  for (const amount of [3500, 4200, 4900]) {
    const email = `buyer-${amount}@example.com`;
    const body = requests.find((request) => request.customer.email === email);
    expect(sessions).toContainEqual(
      expect.objectContaining({ buyer_email: email, gross_amount: amount }),
    );
    expect(body).toMatchObject({ product_id: "remote-product", units: 1, custom_price: amount });
    expect(body).not.toHaveProperty("discount_code");
  }
  for (const row of sessions) {
    expect(row.metadata).toMatchObject({
      provider_product_id: "remote-product",
      pay_what_you_want: true,
    });
  }
});

it("keeps a fixed Creem one-time checkout free of custom price overrides", async () => {
  mockReusableCatalogue();
  await createCreemCommerceCheckout({
    product: { ...payWhatYouWantProduct, settings: {} },
    email: "buyer@example.com",
    growth: {} as never,
  });
  expect(mocks.request.mock.calls[0][3].body.price).toBe(3500);
  expect(mocks.request.mock.calls[1][3].body).not.toHaveProperty("custom_price");
});

function discountPage(items: Record<string, unknown>[], totalRecords = items.length, page = 1) {
  const totalPages = Math.ceil(totalRecords / 100);
  return {
    items,
    pagination: {
      total_records: totalRecords,
      total_pages: totalPages,
      current_page: page,
      next_page: page < totalPages ? page + 1 : null,
      prev_page: page > 1 ? page - 1 : null,
    },
  };
}

function mockDiscountSearch(reply: (path: string) => unknown) {
  mocks.request.mockReset().mockImplementation(async (_key, _env, path) => {
    if (path === "/v1/products") return { id: "remote-product" };
    if (path.startsWith("/v1/discounts/search")) return reply(path);
    return { id: "checkout", checkout_url: "https://checkout.example" };
  });
}

const pwywCheckout = () =>
  createCreemCommerceCheckout({
    product: payWhatYouWantProduct,
    email: "buyer@example.com",
    growth: {} as never,
  });

it.each([
  ["global missing scope", { id: "global", status: "active" }],
  ["scheduled global", { id: "scheduled", status: "scheduled" }],
  [
    "scheduled product",
    { id: "scheduled-product", status: "scheduled", applies_to_products: ["remote-product"] },
  ],
  ["global empty scope", { id: "global", status: "active", applies_to_products: [] }],
  ["global null scope", { id: "global", status: "active", applies_to_products: null }],
  ["product", { id: "product-code", status: "active", applies_to_products: ["remote-product"] }],
])(
  "blocks PWYW before session creation for an applicable %s discount",
  async (_label, discount) => {
    const sessions = mockReusableCatalogue();
    mockDiscountSearch(() => discountPage([discount]));
    await expect(pwywCheckout()).rejects.toThrow("disabled hosted discounts");
    expect(sessions).toEqual([]);
    expect(mocks.request.mock.calls.filter((call) => call[2] === "/v1/checkouts")).toEqual([]);
    expect(
      mocks.request.mock.calls.filter((call) => call[2].startsWith("/v1/discounts")),
    ).toHaveLength(1);
  },
);

it.each([
  ["expired date", { id: "expired", status: "active", expiry_date: "2020-01-01T00:00:00Z" }],
  ["inactive", { id: "inactive", status: "inactive" }],
  ["deleted", { id: "deleted", status: "deleted" }],
  ["expired status", { id: "expired", status: "expired" }],
  ["other product", { id: "other", status: "active", applies_to_products: ["fixed-old-product"] }],
])("allows PWYW with a verified %s discount", async (_label, discount) => {
  const sessions = mockReusableCatalogue();
  mockDiscountSearch(() => discountPage([discount]));
  await expect(pwywCheckout()).resolves.toHaveProperty("url");
  expect(sessions).toHaveLength(1);
});

it("reads the complete second page within a two-request discount limit", async () => {
  const sessions = mockReusableCatalogue();
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    id: `inactive-${index}`,
    status: "inactive",
  }));
  mockDiscountSearch((path) =>
    path.includes("page_number=1")
      ? discountPage(firstPage, 101)
      : discountPage([{ id: "global-second-page", status: "active" }], 101, 2),
  );
  await expect(pwywCheckout()).rejects.toThrow("disabled hosted discounts");
  expect(sessions).toEqual([]);
  const searches = mocks.request.mock.calls.filter((call) =>
    call[2].startsWith("/v1/discounts/search"),
  );
  expect(searches.map((call) => call[2])).toEqual([
    "/v1/discounts/search?page_number=1&page_size=100",
    "/v1/discounts/search?page_number=2&page_size=100",
  ]);
});

it("allows a complete bounded two-page catalogue with no applicable coupons", async () => {
  mockReusableCatalogue();
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    id: `inactive-${index}`,
    status: "inactive",
  }));
  mockDiscountSearch((path) =>
    path.includes("page_number=1")
      ? discountPage(firstPage, 101)
      : discountPage(
          [{ id: "other", status: "active", applies_to_products: ["other-product"] }],
          101,
          2,
        ),
  );
  await expect(pwywCheckout()).resolves.toHaveProperty("url");
  expect(
    mocks.request.mock.calls.filter((call) => call[2].startsWith("/v1/discounts/search")),
  ).toHaveLength(2);
});

it.each([
  ["too many pages", () => discountPage([], 201)],
  ["missing pagination", () => ({ items: [] })],
  ["truncated list", () => discountPage([], 1)],
  ["unknown coupon status", () => discountPage([{ id: "unknown", status: "mystery" }])],
  [
    "invalid expiry",
    () => discountPage([{ id: "invalid", status: "active", expiry_date: "not-a-date" }]),
  ],
  [
    "network error",
    () => {
      throw new Error("Unavailable");
    },
  ],
])(
  "fails closed before session creation when discount verification has %s",
  async (_label, reply) => {
    const sessions = mockReusableCatalogue();
    mockDiscountSearch(reply);
    await expect(pwywCheckout()).rejects.toThrow("verified disabled hosted discounts");
    expect(sessions).toEqual([]);
    expect(mocks.request.mock.calls.filter((call) => call[2] === "/v1/checkouts")).toEqual([]);
    expect(
      mocks.request.mock.calls.filter((call) => call[2].startsWith("/v1/discounts/search")),
    ).toHaveLength(1);
  },
);

it("uses a separate PWYW catalogue SKU so prior product coupons are not inherited", async () => {
  mockReusableCatalogue();
  mockDiscountSearch(() => discountPage([]));
  await createCreemCommerceCheckout({
    product: { ...payWhatYouWantProduct, price_amount: 1900, settings: {} },
    email: "buyer@example.com",
    growth: {} as never,
  });
  await pwywCheckout();
  expect(mocks.request.mock.calls.filter((call) => call[2] === "/v1/products")).toHaveLength(2);
});

it("blocks publication for global Creem coupons without creating a remote product or session", async () => {
  const sessions = mockReusableCatalogue();
  mockDiscountSearch(() => discountPage([{ id: "global", status: "active" }]));
  await expect(validateCreemPayWhatYouWantPublication(payWhatYouWantProduct)).rejects.toThrow(
    "disabled hosted discounts",
  );
  expect(sessions).toEqual([]);
  expect(mocks.request.mock.calls.map((call) => call[2])).toEqual([
    "/v1/discounts/search?page_number=1&page_size=100",
  ]);
});

it("allows new PWYW publication with only other-product coupons without creating a remote SKU", async () => {
  const sessions = mockReusableCatalogue();
  mockDiscountSearch(() =>
    discountPage([{ id: "old-fixed", status: "active", applies_to_products: ["remote-product"] }]),
  );
  await expect(
    validateCreemPayWhatYouWantPublication(payWhatYouWantProduct),
  ).resolves.toBeUndefined();
  expect(sessions).toEqual([]);
  expect(mocks.request.mock.calls.map((call) => call[2])).toEqual([
    "/v1/discounts/search?page_number=1&page_size=100",
  ]);
});

it("blocks a coupon on the matching existing PWYW SKU during publication", async () => {
  const sessions = mockReusableCatalogue();
  mockDiscountSearch(() => discountPage([]));
  await pwywCheckout();
  mockDiscountSearch(() =>
    discountPage([
      { id: "pwyw-product-code", status: "active", applies_to_products: ["remote-product"] },
    ]),
  );
  await expect(validateCreemPayWhatYouWantPublication(payWhatYouWantProduct)).rejects.toThrow(
    "disabled hosted discounts",
  );
  expect(sessions).toHaveLength(1);
  expect(mocks.request.mock.calls.map((call) => call[2])).toEqual([
    "/v1/discounts/search?page_number=1&page_size=100",
  ]);
});

it("does not inherit old fixed-SKU coupons during PWYW publication", async () => {
  mockReusableCatalogue();
  mockDiscountSearch(() => discountPage([]));
  await createCreemCommerceCheckout({
    product: { ...payWhatYouWantProduct, price_amount: 1900, settings: {} },
    email: "buyer@example.com",
    growth: {} as never,
  });
  mockDiscountSearch(() =>
    discountPage([{ id: "old-fixed", status: "active", applies_to_products: ["remote-product"] }]),
  );
  await expect(
    validateCreemPayWhatYouWantPublication(payWhatYouWantProduct),
  ).resolves.toBeUndefined();
  expect(mocks.request.mock.calls.map((call) => call[2])).toEqual([
    "/v1/discounts/search?page_number=1&page_size=100",
  ]);
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  finalize: vi.fn(),
  apply: vi.fn(),
  claim: vi.fn(),
  complete: vi.fn(),
  fail: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock("@/lib/secret-crypto.server", () => ({
  decryptServerSecret: async () => "local-test-secret",
}));
vi.mock("@/lib/commerce-fulfillment.server", () => ({
  commerceOrderMetadata: (_session: unknown, metadata: unknown) => metadata,
  finalizeCommerceFulfillment: mocks.finalize,
}));
vi.mock("@/lib/commerce-webhook-receipts.server", () => ({
  claimCommerceWebhookEvent: mocks.claim,
  completeCommerceWebhookEvent: mocks.complete,
  failCommerceWebhookEvent: mocks.fail,
}));
vi.mock("@/lib/commerce-subscription-lifecycle.server", () => ({
  applyCommerceSubscriptionLifecycle: mocks.apply,
  creemSubscriptionState: vi.fn(),
}));
vi.mock("./client.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client.server")>()),
  getCreemPaymentAccountById: async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    creator_id: "creator",
    provider_account_id: "account",
    webhook_secret_ciphertext: "encrypted",
    environment: "test",
  }),
}));
import { handleCreemWebhook } from "./webhook.server";

const session = {
  id: "22222222-2222-4222-8222-222222222222",
  product_id: "product",
  creator_id: "creator",
  provider_checkout_id: "checkout",
  gross_amount: 1900,
  currency: "usd",
  status: "pending",
  buyer_email: "buyer@example.test",
  metadata: { provider_product_id: "creem-product", pay_what_you_want: true },
  access_token_hash: "original-token",
};
const checkout = {
  id: "checkout",
  request_id: session.id,
  status: "completed",
  mode: "test",
  product: { id: "creem-product", billing_type: "onetime" },
  order: {
    id: "order",
    status: "paid",
    amount: 1900,
    sub_total: 1900,
    amount_due: 1900,
    amount_paid: 1900,
    tax_amount: 0,
    discount_amount: 0,
    currency: "USD",
  },
  customer: { id: "customer", email: "buyer@example.test" },
};
async function deliver(
  order: Record<string, unknown>,
  checkoutOverrides: Record<string, unknown> = {},
) {
  const body = JSON.stringify({
    id: "event-paid",
    eventType: "checkout.completed",
    object: { ...checkout, ...checkoutOverrides, order: { ...checkout.order, ...order } },
  });
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("local-test-secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = Array.from(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  return handleCreemWebhook(
    new Request("https://local.test/webhook", {
      method: "POST",
      headers: { "creem-signature": signature },
      body,
    }),
    "11111111-1111-4111-8111-111111111111",
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.claim.mockResolvedValue("claimed");
  mocks.rpc.mockResolvedValue({ data: { order_id: "order" }, error: null });
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: session, error: null }),
      single: async () => ({
        data: table === "commerce_products" ? { id: "product", creator_id: "creator" } : session,
        error: null,
      }),
    };
    return query;
  });
});
afterEach(() => vi.restoreAllMocks());

describe("Creem PWYW actual collection validation", () => {
  it("rejects a late hosted coupon even when the order amount still equals the expected price", async () => {
    const result = await deliver({
      amount: 1900,
      amount_due: 1400,
      amount_paid: 1400,
      discount_amount: 500,
      discount: "late-coupon",
    });
    expect(result.status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("rejects underpayment even without an indicated coupon", async () => {
    const result = await deliver({ amount_paid: 1400 });
    expect(result.status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("accepts the documented EUR taxed wire shape without optional discount fields", async () => {
    const documentedSession = { ...session, gross_amount: 1000, currency: "eur" };
    mocks.from.mockImplementation((table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: documentedSession }),
        single: async () => ({
          data:
            table === "commerce_products"
              ? { id: "product", creator_id: "creator" }
              : documentedSession,
        }),
      };
      return query;
    });
    // https://docs.creem.io/code/webhooks.md checkout.completed order fields.
    expect(
      (
        await deliver({
          amount: 1000,
          currency: "EUR",
          sub_total: 1000,
          tax_amount: 210,
          amount_due: 1210,
          amount_paid: 1210,
          discount_amount: undefined,
        })
      ).status,
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fulfill_provider_commerce_order_with_period",
      expect.objectContaining({
        p_gross_amount: 1000,
        p_tax_amount: 210,
        p_currency: "eur",
      }),
    );
  });
  it("accepts an undiscounted order when optional discount_amount is omitted", async () => {
    expect((await deliver({ discount_amount: undefined })).status).toBe(200);
    expect(mocks.finalize).toHaveBeenCalledOnce();
  });
  it("rejects an applied order discount even when optional discount_amount is omitted", async () => {
    expect((await deliver({ discount_amount: undefined, discount: "late-coupon" })).status).toBe(
      500,
    );
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("rejects an applied checkout discount when order discount fields are omitted", async () => {
    expect(
      (
        await deliver(
          { discount_amount: undefined },
          { discount: { id: "late-coupon", discountCode: "LATE50" } },
        )
      ).status,
    ).toBe(500);
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("fulfills exact paid offer amounts", async () => {
    expect((await deliver({})).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fulfill_provider_commerce_order_with_period",
      expect.objectContaining({
        p_gross_amount: 1900,
        p_tax_amount: 0,
        p_currency: "usd",
      }),
    );
    expect(mocks.finalize).toHaveBeenCalledOnce();
  });
  it("accepts full collection with legitimate tax and records the pretax price", async () => {
    expect(
      (await deliver({ amount: 1900, amount_due: 2280, amount_paid: 2280, tax_amount: 380 }))
        .status,
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fulfill_provider_commerce_order_with_period",
      expect.objectContaining({
        p_gross_amount: 1900,
        p_tax_amount: 380,
        p_net_amount: 1900,
      }),
    );
  });
  it("validates complete FX payment when fx_amount contains the charged total", async () => {
    expect(
      (
        await deliver({
          amount: 1900,
          amount_due: 23760,
          amount_paid: 23760,
          tax_amount: 3960,
          fx_currency: "SEK",
          fx_amount: 23760,
          fx_rate: 10.42,
        })
      ).status,
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fulfill_provider_commerce_order_with_period",
      expect.objectContaining({
        p_gross_amount: 1900,
        p_tax_amount: 0,
        p_currency: "usd",
        p_metadata: expect.objectContaining({
          creem_paid_currency: "sek",
          creem_amount_paid: 23760,
        }),
      }),
    );
  });
  it("accepts full FX collection when fx_amount is the converted pretax price", async () => {
    expect(
      (
        await deliver({
          amount: 1900,
          sub_total: 1900,
          amount_due: 22800,
          amount_paid: 22800,
          tax_amount: 3800,
          fx_currency: "SEK",
          fx_amount: 19000,
        })
      ).status,
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fulfill_provider_commerce_order_with_period",
      expect.objectContaining({
        p_gross_amount: 1900,
        p_tax_amount: 0,
        p_currency: "usd",
        p_metadata: expect.objectContaining({
          creem_tax_amount: 3800,
          creem_paid_currency: "sek",
          creem_fx_amount: 19000,
        }),
      }),
    );
  });
  it.each([
    ["missing paid amount", { amount_paid: undefined }],
    ["missing due amount", { amount_due: undefined }],
    ["missing subtotal", { sub_total: undefined }],
    ["missing tax amount", { tax_amount: undefined }],
    ["different subtotal", { sub_total: 1400 }],
    ["noninteger paid", { amount_paid: 1900.5 }],
    ["negative tax", { tax_amount: -1 }],
    ["different currency", { currency: "EUR" }],
    [
      "incomplete FX payment",
      { fx_currency: "SEK", fx_amount: 20000, amount_due: 20000, amount_paid: 19000 },
    ],
    ["invalid FX amount", { fx_currency: "SEK", fx_amount: 0 }],
    ["invalid FX currency", { fx_currency: "not-a-currency" }],
  ])("fails closed for %s", async (_label, order) => {
    const result = await deliver(order);
    expect(result.status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it("preserves legacy fixed-price webhook payload support", async () => {
    mocks.from.mockImplementation((table: string) => {
      const fixedSession = { ...session, metadata: { provider_product_id: "creem-product" } };
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: fixedSession }),
        single: async () => ({
          data:
            table === "commerce_products" ? { id: "product", creator_id: "creator" } : fixedSession,
        }),
      };
      return query;
    });
    expect(
      (
        await deliver({
          amount_paid: undefined,
          discount_amount: undefined,
          sub_total: undefined,
          tax_amount: undefined,
          amount_due: undefined,
        })
      ).status,
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fulfill_provider_commerce_order_with_period",
      expect.objectContaining({ p_gross_amount: 1900, p_tax_amount: 0 }),
    );
  });
});

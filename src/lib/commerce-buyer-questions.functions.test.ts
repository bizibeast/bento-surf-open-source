/* eslint-disable @typescript-eslint/no-explicit-any -- Network/database boundaries are isolated for checkout tests. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  product: {} as any,
  provider: "stripe",
  from: vi.fn(),
  rpc: vi.fn(),
  adapter: vi.fn(),
  customer: vi.fn(),
  followUp: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    let validator = (input: any) => input;
    const chain: any = {
      middleware: () => chain,
      validator: (next: any) => {
        validator = next;
        return chain;
      },
      handler:
        (fn: any) =>
        async ({ data }: any) =>
          fn({ data: validator(data), context: {} }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./request-security.server", () => ({
  enforceRequestRateLimit: vi.fn(),
  enforceInternalJobSecret: vi.fn(),
}));
vi.mock("./plan.server", async (original) => ({
  ...(await original<typeof import("./plan.server")>()),
  getPlan: async () => "pro",
}));
vi.mock("./plans", async (original) => ({
  ...(await original<typeof import("./plans")>()),
  planHasEntitlement: () => true,
}));
vi.mock("./payment-connection-policy.server", async (original) => ({
  ...(await original<typeof import("./payment-connection-policy.server")>()),
  requireReadyCreatorPaymentProvider: vi.fn(),
}));
vi.mock("./secret-crypto.server", () => ({
  encryptServerSecret: async (value: string) => value,
  decryptServerSecret: async (value: string) => value,
}));
vi.mock("./email.server", () => ({ enqueueCommerceOrderEmails: vi.fn() }));
vi.mock("./customer-library-auth.server", () => ({ currentCustomerSession: mocks.customer }));
vi.mock("./priority-dm.server", () => ({ loadPriorityDmPaidFollowUp: mocks.followUp }));
vi.mock("@/integrations/stripe/checkout.server", () => ({
  createStripeCommerceCheckout: (input: unknown) => mocks.adapter("stripe", input),
}));
vi.mock("@/integrations/paypal/checkout.server", () => ({
  createPayPalCommerceCheckout: (input: unknown) => mocks.adapter("paypal", input),
}));
vi.mock("@/integrations/razorpay/checkout.functions", () => ({
  createRazorpayCommerceCheckout: (input: unknown) => mocks.adapter("razorpay", input),
}));
vi.mock("@/integrations/polar/checkout.server", () => ({
  createPolarCommerceCheckout: (input: unknown) => mocks.adapter("polar", input),
}));
vi.mock("@/integrations/dodo/checkout.server", () => ({
  createDodoCommerceCheckout: (input: unknown) => mocks.adapter("dodo", input),
}));
vi.mock("@/integrations/creem/checkout.server", () => ({
  createCreemCommerceCheckout: (input: unknown) => mocks.adapter("creem", input),
}));

import {
  createCommerceCheckout,
  previewCommerceCheckout,
  productDraftSchema,
} from "./commerce.functions";
import { commerceBuyerQuestions, commerceBuyerQuestionsVersion } from "./commerce-buyer-questions";
import { commerceProductPublishabilityError } from "./commerce";

const id = "11111111-1111-4111-8111-111111111111";
const question = { id, question: "What do you want to learn?", required: true };
const website = {
  sections: [{ id: "intake", title: "Before you begin", body: "", buyerQuestions: [question] }],
};
const input = () => ({
  productId: mocks.product.id,
  email: "buyer@example.com",
  answers: { [`bq_${id}`]: " Build a course " },
  buyerQuestionsVersion: commerceBuyerQuestionsVersion(
    commerceBuyerQuestions(mocks.product.settings, mocks.product.kind),
  ),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.provider = "stripe";
  mocks.product = {
    id: "33333333-3333-4333-8333-333333333333",
    creator_id: "44444444-4444-4444-8444-444444444444",
    kind: "course",
    status: "published",
    title: "Course",
    description: "Course",
    slug: "course",
    public_slug: "course",
    pricing_type: "one_time",
    price_amount: 1900,
    currency: "usd",
    billing_interval: null,
    cta_label: "Buy",
    sales_count: 0,
    inventory_limit: null,
    settings: { lessons: [{ id: "lesson", title: "Lesson", body: "Content" }], website },
  };
  mocks.from.mockImplementation((table) => {
    const query: any = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === "commerce_products" ? mocks.product : null,
        error: null,
      }),
      single: async () => ({
        data: {
          commerce_payment_provider: mocks.provider,
          username: "creator",
          page_published: true,
        },
        error: null,
      }),
    };
    return query;
  });
  mocks.rpc.mockResolvedValue({
    data: { order_id: "order-free", created_new_order: true },
    error: null,
  });
  mocks.adapter.mockResolvedValue({ url: "https://checkout.example.com" });
  mocks.customer.mockResolvedValue(null);
  mocks.followUp.mockResolvedValue({
    id: "55555555-5555-4555-8555-555555555555",
    freeFollowUpsRemaining: 0,
    followUpPriceAmount: 500,
    currency: "usd",
  });
});

describe("buyer questions at the canonical checkout boundary", () => {
  it.each(["stripe", "paypal", "razorpay", "polar", "dodo", "creem"])(
    "passes canonical labels and answers to %s fulfillment metadata",
    async (provider) => {
      mocks.provider = provider;
      await createCommerceCheckout({ data: input() });
      expect(mocks.adapter.mock.calls[0]).toMatchObject([
        provider,
        { buyerAnswers: [{ question: question.question, answer: "Build a course" }] },
      ]);
    },
  );

  it("persists the same private answers on free claims", async () => {
    mocks.product.pricing_type = "free";
    mocks.product.price_amount = 0;
    await createCommerceCheckout({ data: input() });
    const free = mocks.rpc.mock.calls.find((call) => call[0] === "claim_free_commerce_offer");
    expect(free?.[1].p_metadata.buyer_answers).toEqual([
      { question: question.question, answer: "Build a course" },
    ]);
  });

  it.each(["missing", "stale", "fabricated"])(
    "rejects %s input before creating any checkout",
    async (mode) => {
      const data: any = input();
      if (mode === "missing") data.answers = {};
      if (mode === "stale") data.buyerQuestionsVersion = "outdated";
      if (mode === "fabricated") data.answers.forged = "A fabricated prompt";
      await expect(createCommerceCheckout({ data })).rejects.toThrow(
        /answer|changed|unknown|refresh/i,
      );
      expect(mocks.adapter).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it("keeps existing authenticated paid follow-ups scoped to the conversation message", async () => {
    mocks.product.kind = "priority_dm";
    mocks.product.settings.responseTimeHours = 48;
    mocks.customer.mockResolvedValue({
      customer: { email_normalized: "buyer@example.com", name: "Buyer" },
    });
    await createCommerceCheckout({
      data: {
        productId: mocks.product.id,
        priorityDmRequestId: "55555555-5555-4555-8555-555555555555",
        email: "buyer@example.com",
        answers: { priority_message: "Follow-up" },
      },
    });
    const answers = mocks.adapter.mock.calls[0][1].buyerAnswers;
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({
      answer: "Follow-up",
      priorityDmRequestId: "55555555-5555-4555-8555-555555555555",
    });
  });

  it("enforces combined legacy and section definition limits when saving and publishing", () => {
    const twenty = Array.from({ length: 20 }, (_, index) => `Legacy ${index}`);
    const product = {
      ...mocks.product,
      kind: "custom_product" as const,
      settings: { website, buyerQuestions: twenty, fulfillmentInstructions: "Email delivery" },
    };
    expect(productDraftSchema.safeParse(product).success).toBe(false);
    expect(commerceProductPublishabilityError(product)).toMatch(/20/);
  });
});

describe("pay what you want at the canonical checkout boundary", () => {
  const enablePwyw = (maximumAmount: number | null = 5000) => {
    mocks.product.settings.payWhatYouWant = { minimumAmount: 1900, maximumAmount };
  };
  const purchase = (payWhatYouWantAmount?: number) => ({
    ...input(),
    ...(payWhatYouWantAmount === undefined ? {} : { payWhatYouWantAmount }),
  });
  const preview = (payWhatYouWantAmount?: number) =>
    previewCommerceCheckout({
      data: {
        productId: mocks.product.id,
        ...(payWhatYouWantAmount === undefined ? {} : { payWhatYouWantAmount }),
      },
    });

  it.each(["stripe", "paypal", "razorpay", "polar", "dodo", "creem"])(
    "quotes and forwards the buyer-selected amount to %s with private answers intact",
    async (provider) => {
      mocks.provider = provider;
      enablePwyw();
      const quote = await preview(3750);
      expect(quote).toMatchObject({ primaryAmount: 3750, grossAmount: 3750 });
      await createCommerceCheckout({ data: purchase(3750) });
      expect(mocks.adapter).toHaveBeenCalledExactlyOnceWith(
        provider,
        expect.objectContaining({
          product: expect.objectContaining({ price_amount: 3750, pricing_type: "one_time" }),
          growth: expect.objectContaining({ primaryAmount: 3750, grossAmount: quote.grossAmount }),
          buyerAnswers: [{ question: question.question, answer: "Build a course" }],
        }),
      );
      expect(mocks.product.price_amount).toBe(1900);
    },
  );

  it.each([undefined, 0, -1, 1899, 5001, 1900.5, 100_000_000])(
    "rejects invalid selected amount %s in both preview and checkout before a provider call",
    async (amount) => {
      enablePwyw();
      await expect(preview(amount)).rejects.toThrow();
      await expect(createCommerceCheckout({ data: purchase(amount) })).rejects.toThrow();
      expect(mocks.adapter).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it.each([1900, 5000])("accepts the inclusive selected-amount boundary %s", async (amount) => {
    enablePwyw();
    expect(await preview(amount)).toMatchObject({ primaryAmount: amount, grossAmount: amount });
    await createCommerceCheckout({ data: purchase(amount) });
    expect(mocks.adapter.mock.calls[0][1].product.price_amount).toBe(amount);
  });

  it("accepts an uncapped offer up to the shared monetary ceiling", async () => {
    enablePwyw(null);
    expect(await preview(99_999_999)).toMatchObject({ grossAmount: 99_999_999 });
    await createCommerceCheckout({ data: purchase(99_999_999) });
    expect(mocks.adapter.mock.calls[0][1].product.price_amount).toBe(99_999_999);
  });

  it.each(["one_time", "free", "subscription"])(
    "rejects selected-amount injection into an ordinary %s offer",
    async (pricingType) => {
      mocks.product.pricing_type = pricingType;
      mocks.product.price_amount = pricingType === "free" ? 0 : 1900;
      mocks.product.billing_interval = pricingType === "subscription" ? "month" : null;
      await expect(preview(3750)).rejects.toThrow();
      await expect(createCommerceCheckout({ data: purchase(3750) })).rejects.toThrow();
      expect(mocks.adapter).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it("revalidates the current limits after a previously valid preview", async () => {
    enablePwyw();
    expect(await preview(3750)).toMatchObject({ grossAmount: 3750 });
    mocks.product.settings.payWhatYouWant.maximumAmount = 3000;
    await expect(createCommerceCheckout({ data: purchase(3750) })).rejects.toThrow();
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("rejects a stale chosen amount after the creator switches back to fixed pricing", async () => {
    enablePwyw();
    expect(await preview(3750)).toMatchObject({ grossAmount: 3750 });
    delete mocks.product.settings.payWhatYouWant;
    await expect(createCommerceCheckout({ data: purchase(3750) })).rejects.toThrow();
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("rejects coupons in preview and checkout for a PWYW product", async () => {
    enablePwyw();
    await expect(
      previewCommerceCheckout({
        data: {
          productId: mocks.product.id,
          payWhatYouWantAmount: 3750,
          discountCode: "SAVE10",
        },
      }),
    ).rejects.toThrow(/pay.what.you.want|discount|coupon/i);
    await expect(
      createCommerceCheckout({ data: { ...purchase(3750), discountCode: "SAVE10" } }),
    ).rejects.toThrow(/pay.what.you.want|discount|coupon/i);
    expect(mocks.adapter).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalledWith("commerce_discount_codes");
  });

  it.each(
    [
      null,
      [],
      { minimumAmount: 0, maximumAmount: null },
      { minimumAmount: "1900", maximumAmount: 5000 },
      { minimumAmount: 1900, maximumAmount: 1800 },
      { minimumAmount: 1900, maximumAmount: 5000.5 },
      { minimumAmount: 1900, maximumAmount: 100_000_000 },
      { minimumAmount: 2000, maximumAmount: 5000 },
    ].map((settings) => ({ settings })),
  )("fails closed for malformed persisted settings $settings", async ({ settings }) => {
    mocks.product.settings.payWhatYouWant = settings;
    await expect(preview()).rejects.toThrow();
    await expect(preview(3750)).rejects.toThrow();
    await expect(createCommerceCheckout({ data: purchase() })).rejects.toThrow();
    await expect(createCommerceCheckout({ data: purchase(3750) })).rejects.toThrow();
    expect(mocks.adapter).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects selected-amount injection into a fixed authenticated priority follow-up", async () => {
    mocks.product.kind = "priority_dm";
    mocks.product.settings.responseTimeHours = 48;
    mocks.customer.mockResolvedValue({
      customer: { email_normalized: "buyer@example.com", name: "Buyer" },
    });
    await expect(
      createCommerceCheckout({
        data: {
          productId: mocks.product.id,
          priorityDmRequestId: "55555555-5555-4555-8555-555555555555",
          email: "buyer@example.com",
          answers: { priority_message: "Follow-up" },
          payWhatYouWantAmount: 3750,
        },
      }),
    ).rejects.toThrow();
    expect(mocks.adapter).not.toHaveBeenCalled();
  });
});

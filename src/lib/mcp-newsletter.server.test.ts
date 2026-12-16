import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  queries: [] as Array<{
    table: string;
    action: string;
    value?: Record<string, unknown>;
    filters: unknown[][];
  }>,
  rpc: vi.fn(),
  entitlement: vi.fn(),
  payment: vi.fn(),
  reconcile: vi.fn(),
  email: vi.fn(),
  rateLimit: vi.fn(),
}));
const owner = "11111111-1111-4111-8111-111111111111";
const foreign = "22222222-2222-4222-8222-222222222222";
const publicationId = "33333333-3333-4333-8333-333333333333";
const productId = "44444444-4444-4444-8444-444444444444";

function from(table: string) {
  const state = {
    table,
    action: "read",
    filters: [] as unknown[][],
    value: undefined as Record<string, unknown> | undefined,
  };
  mocks.queries.push(state);
  const result = (single = false) => {
    let rows = (mocks.rows[table] ?? []).filter((row) =>
      state.filters.every(([key, value]) => row[String(key)] === value),
    );
    if (state.action === "insert") {
      const row = { id: table === "commerce_products" ? productId : publicationId, ...state.value };
      (mocks.rows[table] ??= []).push(row);
      rows = [row];
    }
    if (state.action === "update") rows.forEach((row) => Object.assign(row, state.value));
    return { data: single ? (rows[0] ?? null) : rows, error: null };
  };
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      state.filters.push([key, value]);
      return query;
    },
    insert: (value: Record<string, unknown>) => {
      state.action = "insert";
      state.value = value;
      return query;
    },
    update: (value: Record<string, unknown>) => {
      state.action = "update";
      state.value = value;
      return query;
    },
    maybeSingle: async () => result(true),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
  };
  return query;
}

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (input: unknown) => input;
    const builder = {
      middleware: () => builder,
      validator: (next: typeof validate) => {
        validate = next;
        return builder;
      },
      handler: (handler: (input: unknown) => unknown) => (input: { data: unknown }) =>
        handler({ data: validate(input.data), context: { userId: owner, supabase: { from } } }),
    };
    return builder;
  },
}));
vi.mock("./profile.functions", () => ({ loadPublicCreatorPage: vi.fn() }));
vi.mock("./public-creator-chrome.server", () => ({ loadPublicCreatorChrome: vi.fn() }));
vi.mock("./pages.functions", () => ({
  setSystemPageVisibility: vi.fn(),
  reconcileNewsletterPageVisibility: mocks.reconcile,
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (table: string) => from(table), rpc: mocks.rpc },
}));
vi.mock("./email.server", () => ({
  recordEmailMarketingCapacityBlock: mocks.email,
  verifyNewsletterConfirmationToken: mocks.email,
}));
vi.mock("./plan.server", () => ({ requirePlanEntitlement: mocks.entitlement }));
vi.mock("./commerce.functions", () => ({
  uniqueProductSlug: vi.fn().mockResolvedValue("studio-notes"),
  uniquePublicProductSlug: vi.fn().mockResolvedValue("studio-notes"),
}));
vi.mock("./payment-connection-policy.server", () => ({
  requireCreatorStorePaymentSetup: mocks.payment,
}));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: mocks.rateLimit }));

import { mutateNewsletterForMcp, newsletterMutationInputSchema } from "./mcp-newsletter.server";
import { createNewsletterPublication, savePaidNewsletterOffer } from "./newsletter.functions";

const context = { userId: owner, supabase: { from } } as never;
const publication = {
  title: "Studio Notes",
  description: "Weekly notes",
  senderName: "Studio",
  postalAddress: "123 Studio Street",
};
const offer = {
  action: "save_paid_offer",
  publicationId,
  priceAmount: 900,
  billingInterval: "month",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows = {
    newsletter_publications: [
      {
        id: publicationId,
        creator_id: owner,
        title: "Studio Notes",
        description: "Weekly notes",
        status: "draft",
        slug: "studio-notes",
        paid_product_id: null,
      },
    ],
    profiles: [{ id: owner, username: "studio", commerce_default_currency: "inr" }],
    commerce_products: [],
  };
  mocks.queries.length = 0;
  mocks.payment.mockResolvedValue({ ready: true, selectedProvider: "stripe" });
  mocks.entitlement.mockResolvedValue(undefined);
  mocks.rpc.mockResolvedValue({ data: { id: publicationId }, error: null });
});

describe("Newsletter MCP publication lifecycle", () => {
  it("exposes all five lifecycle inputs through MCP discovery without a currency default", () => {
    const schema = z.toJSONSchema(newsletterMutationInputSchema, { io: "input" });
    const variants = schema.oneOf as Array<{
      properties: Record<string, { const?: string; default?: unknown }>;
      required: string[];
    }>;
    expect(variants.map((variant) => variant.properties.action.const)).toEqual([
      "create_publication",
      "update_publication",
      "set_default",
      "archive_publication",
      "save_paid_offer",
    ]);
    expect(variants[4].required).not.toContain("currency");
    expect(variants[4].properties.currency.default).toBeUndefined();
  });

  it("shares UI create validation and publication storage", async () => {
    mocks.rows.newsletter_publications = [];
    const created = await mutateNewsletterForMcp(context, {
      action: "create_publication",
      ...publication,
    });
    expect(created).toMatchObject({
      creator_id: owner,
      title: "Studio Notes",
      status: "draft",
      is_default: true,
    });
    const nativeWrite = mocks.queries.find((query) => query.action === "insert")?.value;
    mocks.rows.newsletter_publications = [];
    mocks.queries.length = 0;
    await createNewsletterPublication({ data: publication });
    expect(mocks.queries.find((query) => query.action === "insert")?.value).toEqual(nativeWrite);
    expect(mocks.entitlement).toHaveBeenCalledWith(
      owner,
      "emailMarketing",
      "Upgrade to use Newsletter.",
    );
  });

  it("updates only an owned publication and reconciles the same workspace", async () => {
    await mutateNewsletterForMcp(context, {
      action: "update_publication",
      publicationId,
      ...publication,
      status: "published",
    });
    expect(mocks.rows.newsletter_publications[0]).toMatchObject({
      status: "published",
      sender_name: "Studio",
    });
    expect(mocks.reconcile).toHaveBeenCalledWith(expect.anything(), owner);
  });

  it.each(["update_publication", "save_paid_offer"])(
    "rejects another creator's publication for %s",
    async (action) => {
      mocks.rows.newsletter_publications[0].creator_id = foreign;
      await expect(
        mutateNewsletterForMcp(
          context,
          action === "update_publication" ? { action, publicationId, ...publication } : offer,
        ),
      ).rejects.toThrow("Newsletter publication not found.");
      expect(mocks.rows.newsletter_publications[0]).toMatchObject({
        creator_id: foreign,
        status: "draft",
      });
      expect(mocks.rows.commerce_products).toEqual([]);
    },
  );

  it.each([
    ["set_default", "set_default_newsletter_publication"],
    ["archive_publication", "archive_newsletter_publication"],
  ])("keeps %s on the existing atomic owned RPC", async (action, rpc) => {
    await mutateNewsletterForMcp(context, {
      action,
      publicationId,
      ...(action === "archive_publication" ? { confirmation: "Studio Notes" } : {}),
    });
    expect(mocks.rpc).toHaveBeenCalledWith(rpc, {
      p_creator_id: owner,
      p_publication_id: publicationId,
      ...(action === "archive_publication" ? { p_confirmation: "Studio Notes" } : {}),
    });
  });

  it("rejects invalid publication fields and archive without confirmation before storage", async () => {
    await expect(
      mutateNewsletterForMcp(context, {
        action: "create_publication",
        ...publication,
        postalAddress: "",
      }),
    ).rejects.toThrow();
    expect(
      newsletterMutationInputSchema.safeParse({ action: "archive_publication", publicationId })
        .success,
    ).toBe(false);
    expect(mocks.queries).toEqual([]);
  });

  it("honors the existing plan gate before publication creation", async () => {
    mocks.entitlement.mockRejectedValue(new Error("Upgrade to use Newsletter."));
    await expect(
      mutateNewsletterForMcp(context, { action: "create_publication", ...publication }),
    ).rejects.toThrow("Upgrade");
    expect(mocks.queries).toEqual([]);
  });

  it("does not expose sending or issue publication actions", () => {
    expect(
      newsletterMutationInputSchema.safeParse({ action: "send_issue", publicationId }).success,
    ).toBe(false);
    expect(mocks.email).not.toHaveBeenCalled();
  });
});

describe("Newsletter MCP paid offers", () => {
  it("uses the saved currency for a new linked offer and the shared UI lifecycle", async () => {
    const product = await mutateNewsletterForMcp(context, offer);
    expect(product).toMatchObject({
      kind: "newsletter",
      currency: "inr",
      settings: { newsletterPublicationId: publicationId },
    });
    expect(mocks.rows.newsletter_publications[0].paid_product_id).toBe(productId);
    expect(mocks.email).not.toHaveBeenCalled();
  });

  it("preserves the linked offer currency when omitted", async () => {
    mocks.rows.newsletter_publications[0].paid_product_id = productId;
    mocks.rows.commerce_products.push({
      id: productId,
      creator_id: owner,
      kind: "newsletter",
      currency: "eur",
      slug: "existing",
      public_slug: "existing",
    });
    expect(await mutateNewsletterForMcp(context, offer)).toMatchObject({
      id: productId,
      currency: "eur",
      slug: "existing",
    });
    expect(mocks.rows.commerce_products).toHaveLength(1);
  });

  it("keeps explicit currency overrides and shares the UI offer helper", async () => {
    const native = await mutateNewsletterForMcp(context, { ...offer, currency: "GBP" });
    expect(native).toMatchObject({ currency: "gbp" });
    await savePaidNewsletterOffer({
      data: { publicationId, priceAmount: 1200, currency: "eur", billingInterval: "year" },
    });
    expect(mocks.rows.commerce_products[0]).toMatchObject({
      currency: "eur",
      price_amount: 1200,
      billing_interval: "year",
    });
    expect(mocks.rows.commerce_products).toHaveLength(1);
  });

  it("rejects an unsupported gateway before product creation", async () => {
    mocks.payment.mockResolvedValue({ ready: true, selectedProvider: "paystack" });
    await expect(mutateNewsletterForMcp(context, { ...offer, currency: "usd" })).rejects.toThrow();
    expect(mocks.rows.commerce_products).toEqual([]);
    expect(mocks.rows.newsletter_publications[0].paid_product_id).toBeNull();
    expect(mocks.email).not.toHaveBeenCalled();
  });

  it("rejects archived publications before payment or product writes", async () => {
    mocks.rows.newsletter_publications[0].status = "archived";
    await expect(mutateNewsletterForMcp(context, offer)).rejects.toThrow("Archived newsletters");
    expect(mocks.payment).not.toHaveBeenCalled();
    expect(mocks.rows.commerce_products).toEqual([]);
  });

  it("does not replace a linked offer owned by another creator", async () => {
    mocks.rows.newsletter_publications[0].paid_product_id = productId;
    mocks.rows.commerce_products.push({
      id: productId,
      creator_id: foreign,
      kind: "newsletter",
      currency: "eur",
    });
    await expect(mutateNewsletterForMcp(context, offer)).rejects.toThrow(
      "Paid newsletter offer could not be loaded.",
    );
    expect(mocks.rows.commerce_products[0]).toEqual({
      id: productId,
      creator_id: foreign,
      kind: "newsletter",
      currency: "eur",
    });
  });

  it("does not guess a new offer's currency when the workspace preference is unavailable", async () => {
    mocks.rows.profiles = [];
    await expect(mutateNewsletterForMcp(context, offer)).rejects.toThrow(
      "Default currency could not be loaded.",
    );
    expect(mocks.rows.commerce_products).toEqual([]);
    expect(mocks.payment).not.toHaveBeenCalled();
  });
});

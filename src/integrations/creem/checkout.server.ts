/* eslint-disable @typescript-eslint/no-explicit-any -- Provider references use service-role tables. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { z } from "zod";
import {
  isHostedAccessKind,
  type CommerceBuyerAnswer,
  type CommerceProductKind,
} from "@/lib/commerce";
import { encryptServerSecret } from "@/lib/secret-crypto.server";
import {
  failCommerceCheckoutSession,
  persistCommerceCheckoutGrowth,
  type CommerceCheckoutGrowth,
} from "@/lib/commerce-growth.server";
import { publicProductSuccessPath, publicProductUrl } from "@/lib/application-urls";
import { creatorPaymentCompatibility } from "@/lib/payment-providers";
import { commercePayWhatYouWantSettings } from "@/lib/commerce-pay-what-you-want";
import {
  creemApiKeyForAccount,
  creemEnvironmentForAccount,
  creemRequest,
  getCreemPaymentAccount,
  type CreemPaymentAccount,
} from "./client.server";

type CheckoutProduct = {
  id: string;
  creator_id: string;
  slug: string;
  public_slug: string;
  creator_username: string;
  kind: string;
  title: string;
  description: string;
  pricing_type: "one_time" | "subscription";
  price_amount: number;
  currency: string;
  billing_interval: "day" | "week" | "month" | "year" | null;
  settings?: unknown;
};

type CreemProduct = { id: string };
type CreemCheckout = { id: string; checkout_url: string };

const DISCOUNT_PAGE_SIZE = 100;
const DISCOUNT_MAX_PAGES = 2;
const discountPageSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        status: z.enum(["active", "inactive", "deleted", "draft", "expired", "scheduled"]),
        expiry_date: z
          .string()
          .refine((value) => Number.isFinite(Date.parse(value)))
          .nullable()
          .optional(),
        applies_to_products: z.array(z.string().min(1)).nullable().optional(),
      }),
    )
    .max(DISCOUNT_PAGE_SIZE),
  pagination: z.object({
    total_records: z.number().int().nonnegative(),
    total_pages: z.number().int().nonnegative(),
    current_page: z.number().int().positive(),
    next_page: z.number().int().positive().nullable(),
    prev_page: z.number().int().positive().nullable(),
  }),
});

/**
 * Creem accepts customer-entered coupons even without discount_code in our
 * checkout request. Read the complete bounded catalogue before opening a PWYW
 * checkout; never modify the merchant's coupons. The webhook must also verify
 * the amount actually collected because coupons can change after this check.
 */
export async function assertCreemPayWhatYouWantDiscountsDisabled(
  account: CreemPaymentAccount,
  providerProductId: string | null,
) {
  const verificationError =
    "Creem pay what you want requires verified disabled hosted discounts. The creator must review Creem discount codes before accepting this payment.";
  const apiKey = await creemApiKeyForAccount(account);
  const environment = creemEnvironmentForAccount(account);
  let totalRecords: number | undefined;
  const seenIds = new Set<string>();
  for (let pageNumber = 1; pageNumber <= DISCOUNT_MAX_PAGES; pageNumber += 1) {
    let page: z.infer<typeof discountPageSchema>;
    try {
      page = discountPageSchema.parse(
        await creemRequest<unknown>(
          apiKey,
          environment,
          `/v1/discounts/search?page_number=${pageNumber}&page_size=${DISCOUNT_PAGE_SIZE}`,
        ),
      );
    } catch {
      throw new Error(verificationError);
    }
    const pagination = page.pagination;
    const expectedPages = Math.ceil(pagination.total_records / DISCOUNT_PAGE_SIZE);
    const expectedNextPage = pageNumber < pagination.total_pages ? pageNumber + 1 : null;
    if (
      pagination.total_records > DISCOUNT_PAGE_SIZE * DISCOUNT_MAX_PAGES ||
      pagination.total_pages > DISCOUNT_MAX_PAGES ||
      (pagination.total_pages !== expectedPages &&
        !(pagination.total_records === 0 && pagination.total_pages === 1)) ||
      pagination.current_page !== pageNumber ||
      pagination.prev_page !== (pageNumber === 1 ? null : pageNumber - 1) ||
      pagination.next_page !== expectedNextPage ||
      (totalRecords !== undefined && totalRecords !== pagination.total_records) ||
      page.items.length !==
        Math.min(
          DISCOUNT_PAGE_SIZE,
          pagination.total_records - (pageNumber - 1) * DISCOUNT_PAGE_SIZE,
        )
    ) {
      throw new Error(verificationError);
    }
    totalRecords = pagination.total_records;
    for (const discount of page.items) {
      if (seenIds.has(discount.id)) throw new Error(verificationError);
      seenIds.add(discount.id);
      if (
        ["active", "scheduled"].includes(discount.status) &&
        (!discount.expiry_date || Date.parse(discount.expiry_date) > Date.now()) &&
        (!discount.applies_to_products?.length ||
          (providerProductId !== null && discount.applies_to_products.includes(providerProductId)))
      ) {
        throw new Error(
          "Creem pay what you want requires disabled hosted discounts. The creator must disable applicable Creem discount codes before accepting this payment.",
        );
      }
    }
    if (pagination.next_page === null) return;
  }
  throw new Error(verificationError);
}

function randomAccessToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type CreemCatalogueProduct = Pick<
  CheckoutProduct,
  | "id"
  | "creator_id"
  | "title"
  | "description"
  | "price_amount"
  | "currency"
  | "billing_interval"
  | "settings"
> & { pricing_type: string };

async function productSyncHash(product: CreemCatalogueProduct) {
  return sha256(
    JSON.stringify({
      title: product.title,
      description: product.description,
      pricingType: product.pricing_type,
      priceAmount: product.price_amount,
      currency: product.currency,
      billingInterval: product.billing_interval,
      // Bump when the remotely-synced checkout configuration changes so
      // existing creator products are recreated with the safe return URL.
      checkoutConfigVersion: 3,
      ...(commercePayWhatYouWantSettings(product) ? { payWhatYouWant: true } : {}),
    }),
  );
}

/** Check publication without creating or changing a remote catalogue product. */
export async function validateCreemPayWhatYouWantPublication(product: CreemCatalogueProduct) {
  const payWhatYouWant = commercePayWhatYouWantSettings(product);
  if (!payWhatYouWant) return;
  const account = await getCreemPaymentAccount(product.creator_id);
  if (!account) throw new Error("This creator has not connected Creem yet.");
  const { data: existing, error } = await (supabaseAdmin as any)
    .from("commerce_product_provider_refs")
    .select("provider_product_id,sync_hash")
    .eq("product_id", product.id)
    .eq("provider", "creem")
    .eq("provider_account_id", account.provider_account_id)
    .maybeSingle();
  if (error) throw new Error("Creem pay-what-you-want discount eligibility could not be verified.");
  const syncHash = await productSyncHash({
    ...product,
    price_amount: payWhatYouWant.minimumAmount,
  });
  // A changed hash creates a fresh PWYW SKU during checkout. Old SKU coupons
  // do not apply there, but store-wide coupons must still block publication.
  await assertCreemPayWhatYouWantDiscountsDisabled(
    account,
    existing?.sync_hash === syncHash ? existing.provider_product_id : null,
  );
}

export function creemSupportsCommerceKind(kind: CommerceProductKind) {
  return creatorPaymentCompatibility("creem", kind, "one_time").supported;
}

function billingPeriod(interval: CheckoutProduct["billing_interval"]) {
  const periods = {
    day: "every-day",
    week: "custom",
    month: "every-month",
    year: "every-year",
  } as const;
  return periods[interval || "month"];
}

async function syncedCreemProduct(product: CheckoutProduct, account: CreemPaymentAccount) {
  const db = supabaseAdmin as any;
  const payWhatYouWant = commercePayWhatYouWantSettings(product);
  if (payWhatYouWant) product = { ...product, price_amount: payWhatYouWant.minimumAmount };
  const syncHash = await productSyncHash(product);
  const { data: existing, error } = await db
    .from("commerce_product_provider_refs")
    .select("*")
    .eq("product_id", product.id)
    .eq("provider", "creem")
    .eq("provider_account_id", account.provider_account_id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (existing?.sync_hash === syncHash) return existing.provider_product_id as string;

  if (product.price_amount < 100) {
    throw new Error("Creem requires paid products to cost at least 1.00 in the selected currency.");
  }
  const apiKey = await creemApiKeyForAccount(account);
  const remote = await creemRequest<CreemProduct>(
    apiKey,
    creemEnvironmentForAccount(account),
    "/v1/products",
    {
      method: "POST",
      body: {
        name: product.title,
        description: product.description || product.title,
        price: product.price_amount,
        currency: product.currency.toUpperCase(),
        billing_type: product.pricing_type === "subscription" ? "recurring" : "onetime",
        ...(product.pricing_type === "subscription"
          ? {
              billing_period: billingPeriod(product.billing_interval),
              ...(product.billing_interval === "week"
                ? { recurring_interval: "week", recurring_interval_count: 1 }
                : {}),
            }
          : {}),
        tax_mode: "exclusive",
        tax_category: "digital-goods-service",
        // A Creem-hosted checkout created outside Bento has no local order
        // reference, so it must never land on the verified success route.
        default_success_url: publicProductUrl(
          product.creator_username,
          product.public_slug,
          process.env.VITE_PUBLIC_URL,
        ),
      },
    },
  );
  if (!remote.id) throw new Error("Creem did not return a product ID.");
  const { error: upsertError } = await db.from("commerce_product_provider_refs").upsert(
    {
      product_id: product.id,
      creator_id: product.creator_id,
      provider: "creem",
      provider_account_id: account.provider_account_id,
      provider_product_id: remote.id,
      sync_hash: syncHash,
    },
    { onConflict: "product_id,provider,provider_account_id" },
  );
  if (upsertError) throw new Error(upsertError.message);
  return remote.id;
}

export async function createCreemCommerceCheckout(input: {
  product: CheckoutProduct;
  email: string;
  name?: string;
  growth: CommerceCheckoutGrowth;
  buyerAnswers?: CommerceBuyerAnswer[];
}) {
  const account = await getCreemPaymentAccount(input.product.creator_id);
  if (!account) throw new Error("This creator has not connected Creem yet.");
  if (!account.charges_enabled || !account.webhook_secret_ciphertext) {
    throw new Error("This creator's Creem account is not ready to accept payments yet.");
  }
  const compatibility = creatorPaymentCompatibility(
    "creem",
    input.product.kind as CommerceProductKind,
    input.product.pricing_type,
    { billingInterval: input.product.billing_interval, currency: input.product.currency },
  );
  if (!compatibility.supported) {
    throw new Error(compatibility.reason || "Creem cannot sell this offer type.");
  }

  const remoteProductId = await syncedCreemProduct(input.product, account);
  if (commercePayWhatYouWantSettings(input.product)) {
    await assertCreemPayWhatYouWantDiscountsDisabled(account, remoteProductId);
  }
  const accessToken = isHostedAccessKind(input.product.kind as CommerceProductKind)
    ? randomAccessToken()
    : null;
  const encryptedAccessToken = accessToken ? await encryptServerSecret(accessToken) : null;
  const sessionId = crypto.randomUUID();
  const buyerEmail = input.email.toLowerCase();
  const db = supabaseAdmin as any;
  const { error: sessionError } = await db.from("commerce_payment_sessions").insert({
    id: sessionId,
    product_id: input.product.id,
    creator_id: input.product.creator_id,
    connection_id: account.id,
    provider: "creem",
    buyer_email: buyerEmail,
    buyer_name: input.name || null,
    gross_amount: input.product.price_amount,
    platform_fee_bps: 0,
    platform_fee_amount: 0,
    currency: input.product.currency.toLowerCase(),
    access_token_hash: accessToken ? await sha256(accessToken) : null,
    metadata: {
      provider_product_id: remoteProductId,
      ...(commercePayWhatYouWantSettings(input.product) ? { pay_what_you_want: true } : {}),
      ...(encryptedAccessToken ? { access_token_ciphertext: encryptedAccessToken } : {}),
      ...(input.buyerAnswers?.length ? { buyer_answers: input.buyerAnswers } : {}),
    },
  });
  if (sessionError) throw new Error(sessionError.message);
  try {
    await persistCommerceCheckoutGrowth({
      sessionId,
      buyerEmail,
      growth: input.growth,
    });
  } catch (error) {
    await failCommerceCheckoutSession(sessionId, error);
    throw error;
  }

  const success = new URLSearchParams({ order: sessionId });
  if (accessToken) success.set("access", accessToken);
  try {
    const checkout = await creemRequest<CreemCheckout>(
      await creemApiKeyForAccount(account),
      creemEnvironmentForAccount(account),
      "/v1/checkouts",
      {
        method: "POST",
        body: {
          product_id: remoteProductId,
          request_id: sessionId,
          units: 1,
          ...(commercePayWhatYouWantSettings(input.product)
            ? { custom_price: input.product.price_amount }
            : {}),
          customer: { email: buyerEmail },
          success_url: `${(process.env.VITE_PUBLIC_URL || "http://localhost:8080").replace(/\/$/, "")}${publicProductSuccessPath(
            input.product.creator_username,
            input.product.public_slug,
          )}?${success.toString()}`,
          metadata: {
            bento_session_id: sessionId,
            bento_product_id: input.product.id,
            bento_creator_id: input.product.creator_id,
            ...(input.name ? { bento_buyer_name: input.name.slice(0, 120) } : {}),
          },
        },
      },
    );
    if (!checkout.id || !checkout.checkout_url) {
      throw new Error("Creem did not return a checkout URL.");
    }
    const { error: updateError } = await db
      .from("commerce_payment_sessions")
      .update({ provider_checkout_id: checkout.id })
      .eq("id", sessionId)
      .eq("status", "pending");
    if (updateError) throw new Error(updateError.message);
    return { url: checkout.checkout_url, test: creemEnvironmentForAccount(account) === "test" };
  } catch (error) {
    await failCommerceCheckoutSession(sessionId, error, {
      ...(encryptedAccessToken ? { access_token_ciphertext: encryptedAccessToken } : {}),
      checkout_error: error instanceof Error ? error.message.slice(0, 500) : "Unknown error",
    });
    throw error;
  }
}

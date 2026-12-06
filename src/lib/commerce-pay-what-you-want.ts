import { z } from "zod";

// All supported one-time checkout APIs can represent this amount in minor units.
export const COMMERCE_PAY_WHAT_YOU_WANT_MAX_AMOUNT = 99_999_999;
export const commercePayWhatYouWantSettingsSchema = z
  .object({
    minimumAmount: z.number().int().positive().max(COMMERCE_PAY_WHAT_YOU_WANT_MAX_AMOUNT),
    maximumAmount: z
      .number()
      .int()
      .positive()
      .max(COMMERCE_PAY_WHAT_YOU_WANT_MAX_AMOUNT)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((value) => value.maximumAmount == null || value.maximumAmount >= value.minimumAmount);

export type CommercePayWhatYouWantSettings = {
  minimumAmount: number;
  maximumAmount: number | null;
};
type Product = {
  kind?: string;
  pricing_type?: string;
  price_amount?: number;
  currency?: string;
  settings?: unknown;
};

export function hasCommercePayWhatYouWantSettings(product: Pick<Product, "settings">) {
  return (
    !!product.settings &&
    typeof product.settings === "object" &&
    Object.hasOwn(product.settings, "payWhatYouWant")
  );
}

/** Read only public bounds, including when an adapter carries a checkout-specific price. */
export function commercePayWhatYouWantSettings(
  product: Product,
): CommercePayWhatYouWantSettings | null {
  if (product.pricing_type !== "one_time" || !hasCommercePayWhatYouWantSettings(product))
    return null;
  const parsed = commercePayWhatYouWantSettingsSchema.safeParse(
    (product.settings as Record<string, unknown>).payWhatYouWant,
  );
  return parsed.success
    ? { ...parsed.data, maximumAmount: parsed.data.maximumAmount ?? null }
    : null;
}

/** Fail closed even if a creator wrote malformed settings directly through the database API. */
export function commercePayWhatYouWantError(product: Product): string | null {
  if (!hasCommercePayWhatYouWantSettings(product)) return null;
  if (
    product.pricing_type !== "one_time" ||
    (product.kind && ["newsletter", "lead_form", "bento_affiliate"].includes(product.kind))
  )
    return "Pay what you want requires a one-time Store offer.";
  const settings = commercePayWhatYouWantSettings(product);
  if (!settings)
    return "Choose a positive minimum and an optional maximum at or above the minimum.";
  if (product.price_amount !== settings.minimumAmount)
    return "The product price must match the pay-what-you-want minimum.";
  return null;
}

export const commercePayWhatYouWantAmountSchema = z
  .number()
  .int()
  .positive()
  .max(COMMERCE_PAY_WHAT_YOU_WANT_MAX_AMOUNT);

export function commercePayWhatYouWantProviderError(
  product: Product,
  provider: string,
  totalAmount?: number,
): string | null {
  const settings = commercePayWhatYouWantSettings(product);
  if (!settings) return null;
  if (provider === "creem" && settings.minimumAmount < 100)
    return "Creem requires a pay-what-you-want minimum of at least 1.00 in the selected currency.";
  // Polar's fixed/ad-hoc price contract documents these currency minimums.
  const polarMinimums: Record<string, number> = {
    usd: 50,
    eur: 50,
    gbp: 40,
    aud: 70,
    cad: 70,
    inr: 6000,
  };
  const currency = product.currency?.toLowerCase() || "";
  const polarMinimum = polarMinimums[currency];
  if (provider === "polar" && polarMinimum && settings.minimumAmount < polarMinimum)
    return `Polar requires a pay-what-you-want minimum of at least ${(polarMinimum / 100).toFixed(2)} ${currency.toUpperCase()}.`;
  if (totalAmount !== undefined && totalAmount > COMMERCE_PAY_WHAT_YOU_WANT_MAX_AMOUNT)
    return "The selected amount and add-ons exceed the maximum checkout amount.";
  return null;
}

/** Resolve the primary product price before discounts, add-ons, fees or gateway creation. */
export function resolveCommercePayWhatYouWantAmount(product: Product, amount?: number): number {
  const error = commercePayWhatYouWantError(product);
  if (error) throw new Error(error);
  const settings = commercePayWhatYouWantSettings(product);
  if (!settings) {
    if (amount !== undefined)
      throw new Error("This offer does not accept a custom payment amount.");
    return Number(product.price_amount ?? 0);
  }
  if (!commercePayWhatYouWantAmountSchema.safeParse(amount).success)
    throw new Error("Choose a valid payment amount in the displayed range.");
  const chosen = amount as number;
  if (
    chosen < settings.minimumAmount ||
    chosen > (settings.maximumAmount ?? COMMERCE_PAY_WHAT_YOU_WANT_MAX_AMOUNT)
  )
    throw new Error("Choose an amount within the creator's minimum and maximum limits.");
  return chosen;
}

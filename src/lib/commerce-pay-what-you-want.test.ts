import { describe, expect, it } from "vitest";
import {
  commercePayWhatYouWantError,
  commercePayWhatYouWantProviderError,
  commercePayWhatYouWantSettings,
  resolveCommercePayWhatYouWantAmount,
} from "./commerce-pay-what-you-want";

const product = {
  kind: "digital_product",
  pricing_type: "one_time",
  price_amount: 500,
  settings: { payWhatYouWant: { minimumAmount: 500, maximumAmount: 2000 } },
};

describe("pay what you want bounds", () => {
  it("accepts inclusive integer bounds and preserves fixed product pricing", () => {
    expect(commercePayWhatYouWantError(product)).toBeNull();
    for (const amount of [500, 1250, 2000])
      expect(resolveCommercePayWhatYouWantAmount(product, amount)).toBe(amount);
    expect(resolveCommercePayWhatYouWantAmount({ ...product, settings: {} })).toBe(500);
  });
  it.each([undefined, 499, 2001, 500.5, NaN, Infinity, "1000", null])(
    "rejects absent, forged or out-of-range buyer amounts: %s",
    (amount) => {
      expect(() => resolveCommercePayWhatYouWantAmount(product, amount as number)).toThrow();
    },
  );
  it.each([
    null,
    true,
    {},
    { minimumAmount: 0, maximumAmount: 2000 },
    { minimumAmount: 500.5, maximumAmount: 2000 },
    { minimumAmount: 500, maximumAmount: 499 },
    { minimumAmount: 500, maximumAmount: 100_000_000 },
    { minimumAmount: "500", maximumAmount: 2000 },
  ])("fails closed for malformed stored settings: %j", (settings) => {
    const malformed = { ...product, settings: { payWhatYouWant: settings } };
    expect(commercePayWhatYouWantError(malformed)).toBeTruthy();
    expect(() => resolveCommercePayWhatYouWantAmount(malformed, 1000)).toThrow();
  });
  it("requires the catalogue price to equal the minimum", () => {
    expect(commercePayWhatYouWantError({ ...product, price_amount: 100 })).toBeTruthy();
    expect(() =>
      resolveCommercePayWhatYouWantAmount({ ...product, price_amount: 100 }, 1000),
    ).toThrow();
    // Gateway adapters receive the final amount but still need the original catalogue minimum.
    expect(commercePayWhatYouWantSettings({ ...product, price_amount: 1000 })).toEqual(
      product.settings.payWhatYouWant,
    );
  });
  it.each(["free", "subscription"])("rejects PWYW settings on %s pricing", (pricing_type) => {
    expect(commercePayWhatYouWantError({ ...product, pricing_type })).toBeTruthy();
  });
  it.each(["newsletter", "lead_form", "bento_affiliate"])(
    "rejects unsupported %s offers",
    (kind) => {
      expect(commercePayWhatYouWantError({ ...product, kind })).toBeTruthy();
    },
  );
  it("uses the bounded platform ceiling when the creator omits a maximum", () => {
    const unlimited = { ...product, settings: { payWhatYouWant: { minimumAmount: 500 } } };
    expect(commercePayWhatYouWantSettings(unlimited)).toEqual({
      minimumAmount: 500,
      maximumAmount: null,
    });
    expect(resolveCommercePayWhatYouWantAmount(unlimited, 99_999_999)).toBe(99_999_999);
    expect(() => resolveCommercePayWhatYouWantAmount(unlimited, 100_000_000)).toThrow();
  });
  it("rejects chosen-price injection into ordinary fixed, free or recurring offers", () => {
    for (const pricing_type of ["free", "one_time", "subscription"])
      expect(() =>
        resolveCommercePayWhatYouWantAmount({ ...product, pricing_type, settings: {} }, 1000),
      ).toThrow();
  });
});

describe("gateway payable ranges", () => {
  it.each([
    ["usd", 50],
    ["eur", 50],
    ["gbp", 40],
    ["aud", 70],
    ["cad", 70],
    ["inr", 6000],
  ] as const)("honors Polar %s minimum", (currency, floor) => {
    const offer = (minimumAmount: number) => ({
      ...product,
      currency,
      price_amount: minimumAmount,
      settings: { payWhatYouWant: { minimumAmount, maximumAmount: null } },
    });
    expect(commercePayWhatYouWantProviderError(offer(floor - 1), "polar")).toBeTruthy();
    expect(commercePayWhatYouWantProviderError(offer(floor), "polar")).toBeNull();
  });
  it("prevents Creem catalogue prices below its floor and totals above the native cap", () => {
    expect(
      commercePayWhatYouWantProviderError(
        {
          ...product,
          price_amount: 1,
          settings: { payWhatYouWant: { minimumAmount: 1, maximumAmount: null } },
        },
        "creem",
      ),
    ).toBeTruthy();
    expect(commercePayWhatYouWantProviderError(product, "creem", 100_000_000)).toBeTruthy();
    expect(commercePayWhatYouWantProviderError(product, "creem", 2500)).toBeNull();
  });
});

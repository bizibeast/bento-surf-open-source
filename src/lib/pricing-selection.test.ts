import { describe, expect, it } from "vitest";
import {
  pricingCheckoutDestination,
  pricingOnboardingDestination,
  pricingSelection,
} from "./pricing-selection";
import { authenticatedEntryDestination } from "./auth-entry";

describe("pricing selection handoff", () => {
  it("ignores retired checkout URLs", () => {
    const target = pricingCheckoutDestination("creator_plus", "yearly");
    expect(target).toBe("/link");
    expect(authenticatedEntryDestination(true, target)).toBe(target);
  });
  it("preserves the selection through onboarding", () => {
    const target = pricingCheckoutDestination("creator", "yearly");
    expect(authenticatedEntryDestination(false, target)).toBe(
      "/onboarding?plan=creator&period=yearly",
    );
    expect(pricingOnboardingDestination("store", "monthly")).toBe(
      "/onboarding?plan=store&period=monthly",
    );
    expect(pricingSelection("invalid", "yearly")).toBeNull();
  });
});

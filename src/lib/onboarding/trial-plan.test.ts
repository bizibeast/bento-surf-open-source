import { expect, it } from "vitest";
import { OFFERED_PLAN_IDS } from "../plans";
import { plansIncluding } from "./showcase";
import { ONBOARDING_DEFAULT_TRIAL_PLAN, onboardingPlanAftercare } from "./trial-plan";

it("defaults to Creator with customer-funded AI and offers no managed plan", () => {
  expect(ONBOARDING_DEFAULT_TRIAL_PLAN).toBe("creator");
  expect(OFFERED_PLAN_IDS).toEqual(["store", "creator"]);
  expect(plansIncluding("brain")).toEqual([]);
  expect(plansIncluding("contentAgent")).toEqual([]);
  expect(plansIncluding("bennyByok")).toEqual(["creator"]);
  expect(onboardingPlanAftercare("creator")).toContain("ChatGPT or Claude");
  expect(onboardingPlanAftercare("creator")).toContain("API key");
  for (const plan of OFFERED_PLAN_IDS) {
    expect(onboardingPlanAftercare(plan)).toContain("downloadable");
    expect(onboardingPlanAftercare(plan)).not.toContain("Creator+");
  }
});

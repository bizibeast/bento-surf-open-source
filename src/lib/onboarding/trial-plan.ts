import type { PaidPlanId } from "../plans";

/**
 * Plan pre-selected on the onboarding trial step. Store and Creator stay one tap away.
 * Creator includes saved memory, external assistants and customer-funded models.
 */
export const ONBOARDING_DEFAULT_TRIAL_PLAN: PaidPlanId = "creator";

/**
 * What a creator keeps from onboarding on each plan. Brain chapters and starter drafts are
 * always saved and downloadable. Creator can use them with the creator's own AI.
 */
export function onboardingPlanAftercare(plan: PaidPlanId) {
  if (plan === "creator_plus")
    return "Your Brain chapters and starter draft open in Brain and Agent as soon as your trial starts.";
  if (plan === "creator")
    return "Use your saved Brain with ChatGPT or Claude through MCP, or connect your API key in Benny. Your chapters and starter draft stay saved and downloadable.";
  return "Benny and creator tools are available on Creator with your own AI. Your chapters and starter draft stay saved and downloadable.";
}

import { z } from "zod";

// Product defaults, not a Meta-published safe quota. Counts every outbound message.
export const DEFAULT_INSTAGRAM_DM_HOURLY_LIMIT = 20;
export const instagramDmHourlyLimitSchema = z.number().int().min(2).max(250);
export const instagramDmLimitInputSchema = z
  .object({
    connectionId: z.string().uuid(),
    hourlyLimit: instagramDmHourlyLimitSchema,
  })
  .strict();
export const instagramDmLimitReadInputSchema = instagramDmLimitInputSchema.pick({
  connectionId: true,
});

export function isInstagramDmBudgetWait(code: string) {
  return ["account_hourly_budget", "account_budget", "account_paused"].includes(code);
}

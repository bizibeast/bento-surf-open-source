import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { COMMERCE_CURRENCIES } from "./commerce-currency";

export const currencySchema = z.enum(COMMERCE_CURRENCIES);
const updateCurrencySchema = z.object({ currency: currencySchema }).strict();

type CurrencyContext = {
  userId: string;
  supabase: import("@supabase/supabase-js").SupabaseClient<
    import("@/integrations/supabase/types").Database
  >;
};
export async function getCommerceCurrencyForCreator(context: CurrencyContext) {
  const { data, error } = await context.supabase
    .from("profiles")
    .select("commerce_default_currency")
    .eq("id", context.userId)
    .single();
  if (error || !data) throw new Error("Default currency could not be loaded.");
  return { currency: currencySchema.parse(data.commerce_default_currency) };
}
export async function setCommerceCurrencyForCreator(context: CurrencyContext, input: unknown) {
  const parsed = updateCurrencySchema.parse(input);
  const { data, error } = await context.supabase
    .from("profiles")
    .update({ commerce_default_currency: parsed.currency })
    .eq("id", context.userId)
    .select("commerce_default_currency")
    .single();
  if (error || !data) throw new Error("Default currency could not be saved. Try again.");
  return { currency: currencySchema.parse(data.commerce_default_currency) };
}
export const getMyCommerceCurrency = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => getCommerceCurrencyForCreator(context));
export const setMyCommerceCurrency = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => updateCurrencySchema.parse(input))
  .handler(({ data, context }) => setCommerceCurrencyForCreator(context, data));

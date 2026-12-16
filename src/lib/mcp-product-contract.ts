import { z } from "zod-v4";
import { COMMERCE_PRODUCT_KINDS } from "./commerce";
import { COMMERCE_CURRENCIES } from "./commerce-currency";

// Discovery must not inject create defaults into a partial edit.
export const mcpProductInputSchema = z
  .object({
    kind: z.enum(COMMERCE_PRODUCT_KINDS.filter((kind) => kind !== "newsletter")),
    title: z.string().trim().min(1).max(120),
    subtitle: z.string().max(180).optional(),
    description: z.string().max(20_000).optional(),
    cover_url: z.url().nullable().optional(),
    pricing_type: z.enum(["free", "one_time", "subscription"]),
    price_amount: z.number().int().min(0).max(100_000_000),
    currency: z
      .string()
      .regex(/^[a-z]{3}$/)
      .optional(),
    billing_interval: z.enum(["day", "week", "month", "year"]).nullable().optional(),
    cta_label: z.string().min(1).max(40),
    settings: z.record(z.string(), z.unknown()).optional(),
    inventory_limit: z.number().int().positive().max(1_000_000).nullable().optional(),
    noindex: z.boolean().optional(),
  })
  .strict();
export const mcpProductMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    product: mcpProductInputSchema,
    addToBento: z.boolean().default(true),
    pageId: z.uuid().nullable().optional(),
  }),
  z.object({ action: z.literal("update"), id: z.uuid(), product: mcpProductInputSchema.partial() }),
  z.object({
    action: z.literal("set_status"),
    id: z.uuid(),
    status: z.enum(["published", "archived"]),
  }),
  z.object({
    action: z.literal("add_to_page"),
    productId: z.uuid(),
    pageId: z.uuid().nullable().optional(),
  }),
  z.object({ action: z.literal("delete"), productId: z.uuid() }),
  z.object({ action: z.literal("set_default_currency"), currency: z.enum(COMMERCE_CURRENCIES) }),
]);

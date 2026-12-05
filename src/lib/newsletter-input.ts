import { z } from "zod";
import { NEWSLETTER_TEMPLATE_IDS } from "./newsletter-templates";

const uuid = z.string().uuid();

const newsletterPublicationStatus = z.enum(["draft", "published"]);
export const newsletterTemplateId = z.enum(NEWSLETTER_TEMPLATE_IDS);
export const newsletterPublicationInput = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1_000),
  senderName: z.string().trim().min(1).max(120),
  replyToEmail: z.string().trim().email().max(254).nullable().optional(),
  postalAddress: z.string().trim().min(1).max(500),
  accentColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable()
    .optional(),
  logoUrl: z.string().url().max(2_048).nullable().optional(),
  defaultTemplateId: newsletterTemplateId.default("editorial"),
  status: newsletterPublicationStatus.default("draft"),
});

export const updateNewsletterPublicationInput = newsletterPublicationInput.extend({
  publicationId: uuid,
});
export const newsletterPublicationIdInput = z.object({ publicationId: uuid });
export const archiveNewsletterPublicationInput = newsletterPublicationIdInput.extend({
  confirmation: z.string().min(1).max(120),
});

export const paidNewsletterOfferSchema = z.object({
  publicationId: uuid,
  priceAmount: z.number().int().positive().max(100_000_000),
  currency: z
    .string()
    .trim()
    .regex(/^[a-z]{3}$/i)
    .transform((value) => value.toLowerCase())
    .optional(),
  billingInterval: z.enum(["month", "year"]),
});

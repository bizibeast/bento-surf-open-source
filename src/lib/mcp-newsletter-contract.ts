import { z } from "zod";
import {
  archiveNewsletterPublicationInput,
  newsletterPublicationIdInput,
  newsletterPublicationInput,
  paidNewsletterOfferSchema,
  updateNewsletterPublicationInput,
} from "./newsletter-input";

/** Publication lifecycle only; sending issues and generic commerce writes stay separate. */
export const newsletterMutationInputSchema = z.discriminatedUnion("action", [
  newsletterPublicationInput.extend({ action: z.literal("create_publication") }),
  updateNewsletterPublicationInput.extend({ action: z.literal("update_publication") }),
  newsletterPublicationIdInput.extend({ action: z.literal("set_default") }),
  archiveNewsletterPublicationInput.extend({ action: z.literal("archive_publication") }),
  paidNewsletterOfferSchema.extend({ action: z.literal("save_paid_offer") }),
]);

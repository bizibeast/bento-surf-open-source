import {
  archiveNewsletterPublicationForCreator,
  createNewsletterPublicationForCreator,
  savePaidNewsletterOfferForCreator,
  setDefaultNewsletterPublicationForCreator,
  updateNewsletterPublicationForCreator,
  type NewsletterCreatorContext,
} from "./newsletter.functions";
import { enforceRequestRateLimit } from "./request-security.server";
import { newsletterMutationInputSchema } from "./mcp-newsletter-contract";

export { newsletterMutationInputSchema } from "./mcp-newsletter-contract";

export async function mutateNewsletterForMcp(context: NewsletterCreatorContext, input: unknown) {
  const data = newsletterMutationInputSchema.parse(input);
  await enforceRequestRateLimit("EXPENSIVE_API_RATE_LIMITER", "mcp-newsletter", context.userId);
  switch (data.action) {
    case "create_publication":
      return createNewsletterPublicationForCreator(context, data);
    case "update_publication":
      return updateNewsletterPublicationForCreator(context, data);
    case "set_default":
      return setDefaultNewsletterPublicationForCreator(context, data);
    case "archive_publication":
      return archiveNewsletterPublicationForCreator(context, data);
    case "save_paid_offer":
      return savePaidNewsletterOfferForCreator(context, data);
  }
}

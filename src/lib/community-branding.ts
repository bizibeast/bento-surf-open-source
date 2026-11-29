import { z } from "zod";
import { parsePublicHttpUrl } from "./safe-url";

/** Branding is public media. An empty value explicitly clears the image. */
export const communityImageUrlSchema = z
  .string()
  .trim()
  .max(2_048)
  .nullable()
  .refine(
    (value) => !value || Boolean(parsePublicHttpUrl(value)),
    "Use a public HTTP or HTTPS image URL.",
  )
  .transform((value) => (value ? parsePublicHttpUrl(value)!.toString() : null));

export type CommunityBrandingProduct = {
  kind?: string;
  cover_url?: unknown;
  settings?: unknown;
};

export function getCommunityBranding(product: CommunityBrandingProduct) {
  if (product.kind !== "paid_community" && product.kind !== "membership") {
    return { avatarUrl: null, coverUrl: null };
  }
  const settings =
    product.settings && typeof product.settings === "object" && !Array.isArray(product.settings)
      ? (product.settings as Record<string, unknown>)
      : {};
  const avatar = communityImageUrlSchema.safeParse(settings.communityAvatarUrl);
  const cover = communityImageUrlSchema.safeParse(product.cover_url);
  return {
    avatarUrl: avatar.success ? avatar.data : null,
    coverUrl: cover.success ? cover.data : null,
  };
}

import type { LocationRewrite } from "@tanstack/react-router";
import { hostnameFromRequestHost, isBentoLandingHost } from "./custom-domain";
import { APP_PAGE_DEFINITIONS, APP_PAGE_SYSTEMS } from "./page-systems";

const publicAppSlugs = new Set<string>([
  ...APP_PAGE_SYSTEMS.map((system) => APP_PAGE_DEFINITIONS[system].publicSlug),
  "newsletter", // Existing singular Newsletter URLs remain supported.
]);
const publicRoutePrefix = "/creator-app/";

type PublicDomainResolver = (input: {
  data: { segments: string[] };
}) => Promise<{ customDomain: string | null } | null>;

/** Use the existing cached public resolver; an arbitrary hostname is never proof of ownership. */
export async function resolveCustomDomainRouting(
  host: string | undefined,
  resolve: PublicDomainResolver,
) {
  const hostname = hostnameFromRequestHost(host);
  if (!hostname || isBentoLandingHost(hostname)) return null;
  const profile = await resolve({ data: { segments: [] } });
  return profile?.customDomain === hostname ? hostname : null;
}

/** Input and output run on both SSR and hydration, retaining the creator's visible URL. */
export function customDomainAppRewrite(
  verifiedHostname: string | null,
): LocationRewrite | undefined {
  if (!verifiedHostname) return undefined;
  return {
    input: ({ url }) => {
      const slug = url.pathname.slice(1);
      if (url.hostname === verifiedHostname && publicAppSlugs.has(slug)) {
        url.pathname = `${publicRoutePrefix}${slug}`;
      }
      return url;
    },
    output: ({ url }) => {
      if (url.hostname === verifiedHostname && url.pathname.startsWith(publicRoutePrefix)) {
        const slug = url.pathname.slice(publicRoutePrefix.length);
        if (publicAppSlugs.has(slug)) url.pathname = `/${slug}`;
      }
      return url;
    },
  };
}

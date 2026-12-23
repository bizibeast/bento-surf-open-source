import { normalizePublicPostUrl } from "@/lib/public-post-stats";
import { discoverPostKey } from "./content-discover-identity";
import { sourcePostEmbed } from "@/lib/content-source-media";

/** Use the official embed's permalink only for display. Provider markup stays inside an inert template. */
export async function readMetaPreview(input: string, signal: AbortSignal, fetcher = fetch) {
  const source = normalizePublicPostUrl(input, { keepMetaOwner: true });
  if (!source || !["Instagram", "Facebook"].includes(source.platform)) return null;
  const path = new URL(source.url).pathname;
  const instagram = source.platform === "Instagram";
  const video = /\/(?:videos|reel)\//.test(path) || path === "/watch";
  const edge = instagram ? "instagram_oembed" : video ? "oembed_video" : "oembed_post";
  const endpoint = new URL("https://graph.facebook.com/v27.0/" + edge);
  endpoint.search = new URLSearchParams({ url: source.url, omitscript: "true" }).toString();
  const response = await fetcher(endpoint, {
    signal,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) return null;
  const data = await response.json();
  if (
    !data ||
    typeof data !== "object" ||
    !("html" in data) ||
    typeof data.html !== "string" ||
    data.html.length > 65536
  )
    return null;
  const template = document.createElement("template");
  template.innerHTML = data.html;
  const element = template.content.querySelector(
    instagram ? "blockquote.instagram-media" : video ? ".fb-video" : ".fb-post",
  );
  const href = element?.getAttribute(instagram ? "data-instgrm-permalink" : "data-href");
  if (!href) return null;
  const confirmed = normalizePublicPostUrl(href);
  if (
    !confirmed ||
    confirmed.platform !== source.platform ||
    discoverPostKey({ sourceUrl: confirmed.url }) !== discoverPostKey({ sourceUrl: source.url })
  )
    return null;
  return sourcePostEmbed(instagram ? confirmed.url : href)?.url ?? null;
}

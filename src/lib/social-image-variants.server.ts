import { reserveProviderUsage } from "./provider-budget.server";
import { imageSize } from "image-size";
import {
  downloadProviderMedia,
  ProviderMediaDownloadError,
  readProviderMediaBytes,
  optimizeProviderImage,
  SOCIAL_IMAGE_OPTIMIZATION_MAX_BYTES,
} from "./social-provider-media";
import { mediaObjectUrl, validateMediaObjectKey } from "./r2-storage.server";
import type { SchedulerMedia } from "./social-scheduler";

function publishingImageUrl(key: string) {
  const url = new URL(mediaObjectUrl(key), process.env.VITE_APP_URL || "http://localhost:8080");
  // Provider pulls must receive the verified file, never an automatic WebP preview.
  url.searchParams.set("original", "1");
  return url.toString();
}

// TikTok caps photos at 1080p in either orientation. Scale down without cropping.
// https://developers.tiktok.com/doc/content-posting-api-media-requirements
function tiktokPhotoInfo(bytes: Uint8Array) {
  try {
    const { width, height, type } = imageSize(bytes);
    if (!width || !height || (type !== "jpg" && type !== "webp")) throw new Error();
    const bounds = width > height ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
    return { bounds, fits: width <= bounds.width && height <= bounds.height, jpeg: type === "jpg" };
  } catch {
    throw new ProviderMediaDownloadError(
      "Cannot read this TikTok photo. Upload a JPEG or WebP image.",
      "invalid_type",
      false,
    );
  }
}

async function prepareTikTokPhoto(response: Response, mimeType: string, maxBytes: number) {
  const source = await readProviderMediaBytes(response, SOCIAL_IMAGE_OPTIMIZATION_MAX_BYTES);
  const info = tiktokPhotoInfo(source);
  if (info.fits && info.jpeg && mimeType === "image/jpeg" && source.byteLength <= maxBytes)
    return null;
  const prepared = await optimizeProviderImage(
    source,
    mimeType,
    maxBytes,
    ["image/jpeg"],
    globalThis.__env__?.IMAGES,
    () => reserveProviderUsage("image_transformations"),
    info.bounds,
  );
  const output = tiktokPhotoInfo(prepared.bytes);
  if (!output.fits || !output.jpeg)
    throw new ProviderMediaDownloadError(
      "TikTok photo could not be resized to 1080p.",
      "invalid_type",
      false,
    );
  return prepared;
}

/** Keep the original immutable and cache a separate destination-sized image. */
export async function prepareSocialImageUrl(
  item: SchedulerMedia,
  maxBytes: number,
  allowedMimeTypes: readonly string[],
  destination?: "tiktok",
): Promise<SchedulerMedia> {
  if (!item.mimeType.startsWith("image/") || item.mimeType === "image/gif") return item;
  const key = validateMediaObjectKey(item.key);
  if (!key || !/^users\/[^/]+\//.test(key))
    throw new ProviderMediaDownloadError(
      "Upload this image through Bento before publishing.",
      "invalid_type",
      false,
    );
  const bucket = globalThis.__env__?.MEDIA_BUCKET;
  if (!bucket)
    throw new ProviderMediaDownloadError(
      "Image preparation is temporarily unavailable.",
      "optimization_unavailable",
      true,
    );
  const original = await bucket.head(key);
  if (!original)
    throw new ProviderMediaDownloadError(
      "This image is unavailable. Upload it again.",
      "unavailable",
      false,
    );
  const mimeType = original.httpMetadata?.contentType || item.mimeType;
  if (!destination && original.size <= maxBytes && allowedMimeTypes.includes(mimeType))
    return { ...item, url: publishingImageUrl(key), size: original.size, mimeType };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify([
        destination ? "tiktok-1080p-v1" : "social-image-v1",
        key,
        original.etag,
        maxBytes,
        allowedMimeTypes,
      ]),
    ),
  );
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  // URL-pull destinations use JPEG. Cache by original version and destination budget.
  const variantKey = `${key.split("/").slice(0, 2).join("/")}/social-variants/${hash}.jpg`;
  const cached = await bucket.head(variantKey);
  if (
    cached &&
    cached.size > 0 &&
    cached.size <= maxBytes &&
    cached.httpMetadata?.contentType === "image/jpeg"
  )
    return {
      ...item,
      key: variantKey,
      url: publishingImageUrl(variantKey),
      size: cached.size,
      mimeType: "image/jpeg",
      name: item.name.replace(/\.[^.]+$/, "") + ".jpg",
    };
  const object = await bucket.get(key);
  if (!object)
    throw new ProviderMediaDownloadError(
      "This image is unavailable. Upload it again.",
      "unavailable",
      false,
    );
  const response = new Response(object.body, {
    headers: { "content-type": mimeType, "content-length": String(object.size) },
  });
  const prepared =
    destination === "tiktok"
      ? await prepareTikTokPhoto(response, mimeType, maxBytes)
      : await downloadProviderMedia(item.url, {
          maxBytes,
          allowedMimeTypes,
          optimizeImage: {
            beforeTransform: () => reserveProviderUsage("image_transformations"),
            images: globalThis.__env__?.IMAGES,
            mimeType,
          },
          fetcher: async () => response,
        });
  if (!prepared) return { ...item, url: publishingImageUrl(key), size: object.size, mimeType };
  if (prepared.mimeType !== "image/jpeg")
    throw new ProviderMediaDownloadError(
      "The optimized image format is invalid.",
      "invalid_type",
      false,
    );
  await bucket.put(variantKey, prepared.bytes, {
    httpMetadata: {
      contentType: "image/jpeg",
      cacheControl: "public, max-age=31536000, immutable",
    },
  });
  return {
    ...item,
    key: variantKey,
    url: publishingImageUrl(variantKey),
    size: prepared.bytes.byteLength,
    mimeType: "image/jpeg",
    name: item.name.replace(/\.[^.]+$/, "") + ".jpg",
  };
}

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isCourseVideoType } from "./commerce";
import { plausibleCommerceToken, resolveCommerceGrantByToken } from "./commerce-access.server";
import {
  commerceAssetOwnerPrefix,
  courseLessonAtPosition,
  resolveBundleDeliveryProductIds,
} from "./commerce-assets.server";
import { getPlan } from "./plan.server";
import { planHasEntitlement } from "./plans";
import { mediaByteRange, validateMediaObjectKey } from "./r2-storage.server";

export const COURSE_VIDEO_PATH = "/api/commerce/course-video/";

export async function handleCourseVideoRequest(
  request: Request,
  env: Pick<Env, "MEDIA_BUCKET" | "PUBLIC_API_RATE_LIMITER">,
) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const [access, lessonId, ...extra] = new URL(request.url).pathname
    .slice(COURSE_VIDEO_PATH.length)
    .split("/");
  const preview = access === "preview";
  if (
    extra.length ||
    (!preview && !plausibleCommerceToken(access)) ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(lessonId ?? "")
  ) {
    return new Response(null, { status: 400 });
  }
  if (env.PUBLIC_API_RATE_LIMITER) {
    const ip = request.headers.get("cf-connecting-ip") || "missing-cloudflare-ip";
    if (!(await env.PUBLIC_API_RATE_LIMITER.limit({ key: `course-video:${ip}` })).success) {
      return new Response(null, { status: 429, headers: { "retry-after": "60" } });
    }
  }

  const db = supabaseAdmin;
  const { data: lesson, error } = await db
    .from("commerce_course_lessons")
    .select(
      "product_id, creator_id, position, is_preview, commerce_products!inner(creator_id, kind, status, settings)",
    )
    .eq("id", lessonId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const product = lesson?.commerce_products;
  if (
    !lesson ||
    !product ||
    product.kind !== "course" ||
    product.creator_id !== lesson.creator_id
  ) {
    return new Response(null, { status: 404 });
  }

  const courseLesson = courseLessonAtPosition(product.settings, lesson.position);
  if (preview) {
    if (
      !lesson.is_preview ||
      !courseLesson?.isPreview ||
      product.status !== "published" ||
      !planHasEntitlement(await getPlan(product.creator_id, "public"), "courses")
    ) {
      return new Response(null, { status: 404 });
    }
  } else {
    const grant = await resolveCommerceGrantByToken(
      db,
      access,
      "product_id, creator_id, delivery_snapshot",
    );
    if (!grant || grant.creator_id !== lesson.creator_id)
      return new Response(null, { status: 403 });
    if (grant.product_id !== lesson.product_id) {
      const { data: bundle, error: bundleError } = await db
        .from("commerce_products")
        .select("settings")
        .eq("id", grant.product_id)
        .eq("creator_id", grant.creator_id)
        .eq("kind", "bundle")
        .maybeSingle();
      if (bundleError) throw new Error(bundleError.message);
      if (
        !bundle ||
        !resolveBundleDeliveryProductIds(
          grant.delivery_snapshot,
          bundle.settings as Record<string, unknown>,
        ).includes(lesson.product_id)
      ) {
        return new Response(null, { status: 403 });
      }
    }
  }

  const key = validateMediaObjectKey(String(courseLesson?.video?.key || ""));
  if (!key?.startsWith(commerceAssetOwnerPrefix(lesson.creator_id)))
    return new Response(null, { status: 404 });
  const head = await env.MEDIA_BUCKET.head(key);
  const mimeType = head?.httpMetadata?.contentType;
  if (!head || !mimeType || !isCourseVideoType(mimeType))
    return new Response(null, { status: 404 });
  const headers = new Headers({
    "cache-control": "private, no-store",
    "content-type": mimeType,
    "content-length": String(head.size),
    "content-disposition": "inline",
    "accept-ranges": "bytes",
    "x-content-type-options": "nosniff",
  });
  if (request.method === "HEAD") return new Response(null, { headers });
  const requestedRange = request.headers.get("range");
  const range = requestedRange ? mediaByteRange(requestedRange, head.size) : null;
  if (requestedRange && !range) {
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${head.size}` },
    });
  }
  if (range) {
    headers.set("content-range", `bytes ${range.start}-${range.end}/${head.size}`);
    headers.set("content-length", String(range.end - range.start + 1));
  }
  const object = await env.MEDIA_BUCKET.get(
    key,
    range ? { range: { offset: range.start, length: range.end - range.start + 1 } } : undefined,
  );
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

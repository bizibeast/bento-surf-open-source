/* eslint-disable @typescript-eslint/no-explicit-any -- Avatar registration columns are managed by the community authentication migration. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  communitySessionTokenFromRequest,
  resolveVerifiedCommunityGrant,
} from "./community-auth.server";
import { handleR2StorageRequest } from "./r2-storage.server";
import { commerceTokenHash } from "./commerce-access.server";
import { normalizeEmailRecipient } from "./email-recipient";
import { cleanupCommunityAvatarObjects } from "./community-avatar-cleanup.server";
import { readResponseBytes, RequestBodyTooLargeError } from "./request-security.server";

export const COMMUNITY_AVATAR_PATH = "/api/community/avatar";
const MAX_AVATAR_BYTES = 1024 * 1024;
const IMAGE_EXTENSIONS: Record<string, readonly string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
};
type AvatarEnv = Partial<Parameters<typeof handleR2StorageRequest>[1]>;
type AvatarContext = Pick<ExecutionContext, "waitUntil">;

function errorResponse(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "cache-control": "no-store" } });
}

export async function handleCommunityAvatarRequest(
  request: Request,
  env: AvatarEnv | undefined,
  context?: AvatarContext,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== COMMUNITY_AVATAR_PATH) return null;
  if (request.method !== "POST") {
    const response = errorResponse("Method not allowed", 405);
    response.headers.set("allow", "POST");
    return response;
  }
  if (request.headers.get("origin") !== url.origin) {
    return errorResponse("A same-origin request is required", 403);
  }
  if (!env?.MEDIA_BUCKET || !context) return errorResponse("Cloudflare R2 is not configured", 503);
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return errorResponse("Community authentication is not configured", 503);
  }

  const token = request.headers.get("x-bento-community-token") ?? "";
  let grant;
  try {
    // A raw Request prevents falling back to TanStack's ambient request cookie.
    // The helper verifies grant activity/expiry, matching product ownership/kind,
    // workspace billing and the grant/email-bound, unrevoked verified session.
    grant = await resolveVerifiedCommunityGrant(
      supabaseAdmin,
      token,
      "id,product_id,creator_id",
      request,
    );
  } catch {
    return errorResponse("Community authentication is temporarily unavailable", 503);
  }
  if (!grant) return errorResponse("Community email verification is required", 401);
  const sessionToken = communitySessionTokenFromRequest(request, grant.id);
  if (!sessionToken) return errorResponse("Community email verification is required", 401);

  const contentType = (request.headers.get("content-type") ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  const extension = (request.headers.get("x-bento-file-extension") ?? "").toLowerCase();
  if (!IMAGE_EXTENSIONS[contentType]?.includes(extension)) {
    return errorResponse("Upload a JPEG, PNG or WebP image", 415);
  }
  let bytes: Uint8Array;
  try {
    const headers = new Headers();
    const declaredLength = request.headers.get("content-length");
    if (declaredLength !== null) headers.set("content-length", declaredLength);
    bytes = await readResponseBytes(new Response(request.body, { headers }), MAX_AVATAR_BYTES);
  } catch (error) {
    return error instanceof RequestBodyTooLargeError
      ? errorResponse("Profile pictures must be one MiB or smaller", 413)
      : errorResponse("The image could not be read", 400);
  }
  if (!bytes.byteLength) return errorResponse("Upload body is required", 400);

  const authorization = {
    p_grant_id: grant.id,
    p_email: normalizeEmailRecipient(grant.buyer_email),
    p_session_token_hash: await commerceTokenHash(sessionToken),
  };
  try {
    const { data, error } = await (supabaseAdmin as any).rpc(
      "begin_commerce_community_avatar_upload",
      authorization,
    );
    if (error || !data || typeof data.allowed !== "boolean") {
      return errorResponse("Profile picture uploads are temporarily unavailable", 503);
    }
    if (!data.allowed)
      return errorResponse("Profile picture upload limit reached. Try again tomorrow.", 429);
  } catch {
    return errorResponse("Profile picture uploads are temporarily unavailable", 503);
  }

  // Rebuild from an empty URL and headers: members cannot select a storage
  // operation, key, owner, quota-exempt avatar kind or optimization bypass.
  const upload = new Request(new URL("/api/storage/upload", url), {
    method: "PUT",
    headers: {
      "content-type": contentType,
      "x-bento-upload-kind": "image",
      "x-bento-file-extension": extension,
      "x-bento-file-size": String(bytes.byteLength),
      "content-length": String(bytes.byteLength),
    },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
  const stored = await handleR2StorageRequest(
    upload,
    { ...env, MEDIA_BUCKET: env.MEDIA_BUCKET },
    context,
    {
      authenticate: async () => grant.creator_id,
    },
  );
  if (!stored) return errorResponse("The image could not be stored", 500);
  if (stored.status !== 201) return stored;

  const { key, publicUrl } = (await stored.json()) as {
    key: string;
    publicUrl: string;
    size: number;
  };
  try {
    const { data, error } = await (supabaseAdmin as any).rpc("register_commerce_community_avatar", {
      ...authorization,
      p_url: publicUrl,
      p_key: key,
    });
    if (error || !data || typeof data.registered !== "boolean" || !Array.isArray(data.cleanupKeys))
      throw new Error("Avatar registration failed");
    if (!data.registered) {
      await cleanupCommunityAvatarObjects({ keys: [key], creatorId: grant.creator_id, env });
      return errorResponse("Community email verification is required", 401);
    }
    await cleanupCommunityAvatarObjects({
      keys: data.cleanupKeys,
      creatorId: grant.creator_id,
      env,
    });
  } catch {
    // Never derive deletion targets from the request or uncommitted old fields.
    await cleanupCommunityAvatarObjects({ keys: [key], creatorId: grant.creator_id, env });
    return errorResponse("The profile picture could not be registered", 500);
  }
  return Response.json(
    { avatarUrl: publicUrl },
    { status: 201, headers: { "cache-control": "no-store" } },
  );
}

import { validateMediaObjectKey } from "./r2-storage.server";
import { adjustCachedR2UserStorageBytes } from "./r2-usage-cache.server";

/** Only pass keys retired by the grant-locked lifecycle RPC, or a just-failed upload. */
export async function cleanupCommunityAvatarObjects({
  keys,
  creatorId,
  env,
}: {
  keys: readonly unknown[];
  creatorId: string;
  env?: { MEDIA_BUCKET?: R2Bucket };
}): Promise<void> {
  if (!/^[a-zA-Z0-9_-]+$/.test(creatorId)) return;
  const prefix = `users/${creatorId}/image/`;
  const safeKeys = [...new Set(keys)]
    .filter(
      (key): key is string =>
        typeof key === "string" &&
        validateMediaObjectKey(key) === key &&
        key.startsWith(prefix) &&
        !key.slice(prefix.length).includes("/"),
    )
    .slice(0, 6);
  if (!safeKeys.length) return;
  if (!env?.MEDIA_BUCKET) {
    console.error("[community-avatar] cleanup unavailable");
    return;
  }
  for (const key of safeKeys) {
    try {
      const object = await env.MEDIA_BUCKET.head(key);
      if (!object) continue;
      if (!Number.isSafeInteger(object.size) || object.size < 0)
        throw new Error("Invalid object size");
      await env.MEDIA_BUCKET.delete(key);
      // A failed deletion must neither release quota nor invalidate its cache.
      await adjustCachedR2UserStorageBytes(creatorId, -object.size);
    } catch {
      console.error("[community-avatar] cleanup failed");
    }
  }
}

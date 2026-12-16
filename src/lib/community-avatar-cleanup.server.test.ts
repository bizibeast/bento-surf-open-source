import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ adjust: vi.fn() }));
vi.mock("./r2-usage-cache.server", () => ({ adjustCachedR2UserStorageBytes: mocks.adjust }));
import { cleanupCommunityAvatarObjects } from "./community-avatar-cleanup.server";

async function cleanup(keys: unknown[], bucket?: R2Bucket, creatorId = "owner-one") {
  await cleanupCommunityAvatarObjects({
    keys,
    creatorId,
    env: bucket ? { MEDIA_BUCKET: bucket } : undefined,
  });
}

function bucketFor() {
  const objects = new Map<string, number>();
  const bucket = {
    head: vi.fn(async (key: string) =>
      objects.has(key) ? { key, size: objects.get(key)! } : null,
    ),
    delete: vi.fn(async (key: string) => {
      objects.delete(key);
    }),
  } as unknown as R2Bucket;
  return { objects, bucket };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.adjust.mockResolvedValue(undefined);
});

describe("retired community avatar cleanup", () => {
  it("deletes a deduplicated retired object and releases its actual stored bytes after deletion", async () => {
    const { objects, bucket } = bucketFor();
    const key = "users/owner-one/image/retired.webp";
    objects.set(key, 37);
    await cleanup([key, key], bucket);
    expect(objects.size).toBe(0);
    expect(bucket.delete).toHaveBeenCalledTimes(1);
    expect(mocks.adjust).toHaveBeenCalledWith("owner-one", -37);
    expect(vi.mocked(bucket.delete).mock.invocationCallOrder[0]).toBeLessThan(
      mocks.adjust.mock.invocationCallOrder[0],
    );
  });

  it("ignores other creators, folders, nested paths and malformed keys", async () => {
    const { objects, bucket } = bucketFor();
    const keys = [
      "users/owner-two/image/private.png",
      "users/owner-one/file/file.pdf",
      "avatars/owner-one/avatar.png",
      "users/owner-one/image/../file.png",
      "users/owner-one/image/nested/file.png",
      "/users/owner-one/image/file.png",
      "users/owner-one/image/file.png?key=x",
    ];
    for (const key of keys) objects.set(key, 30);
    await cleanup([...keys, null, {}], bucket);
    expect(objects.size).toBe(keys.length);
    expect(bucket.head).not.toHaveBeenCalled();
    expect(bucket.delete).not.toHaveBeenCalled();
    expect(mocks.adjust).not.toHaveBeenCalled();
  });

  it("never releases quota or changes its cache after a failed deletion", async () => {
    const { objects, bucket } = bucketFor();
    const key = "users/owner-one/image/retired.png";
    objects.set(key, 37);
    vi.mocked(bucket.delete).mockRejectedValue(new Error(`do not log ${key}`));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await cleanup([key], bucket);
    expect(objects.has(key)).toBe(true);
    expect(mocks.adjust).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("[community-avatar] cleanup failed");
    log.mockRestore();
  });

  it("does not decrement accounting for objects already absent", async () => {
    const { bucket } = bucketFor();
    await cleanup(["users/owner-one/image/missing.png"], bucket);
    expect(bucket.head).toHaveBeenCalledTimes(1);
    expect(bucket.delete).not.toHaveBeenCalled();
    expect(mocks.adjust).not.toHaveBeenCalled();
  });

  it("bounds cleanup work even if an unexpected oversized key list is returned", async () => {
    const { objects, bucket } = bucketFor();
    const keys = Array.from({ length: 12 }, (_, i) => `users/owner-one/image/${i}.png`);
    for (const key of keys) objects.set(key, 5);
    await cleanup(keys, bucket);
    expect(bucket.delete).toHaveBeenCalledTimes(6);
    expect(objects.size).toBe(6);
  });

  it("supports preference updates with no cleanup objects and no local R2 binding", async () => {
    await expect(cleanup([])).resolves.toBeUndefined();
    expect(mocks.adjust).not.toHaveBeenCalled();
  });
});

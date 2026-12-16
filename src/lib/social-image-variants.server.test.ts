import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareSocialImageUrl } from "./social-image-variants.server";
import { buildInstagramMediaParams } from "./social-publisher.server";

const priorEnv = globalThis.__env__;
afterEach(() => {
  globalThis.__env__ = priorEnv;
  vi.restoreAllMocks();
});
describe("destination image variants", () => {
  it("keeps the original and reuses the derivative on retry", async () => {
    const item = {
      key: "users/creator/image/photo.png",
      url: "https://bento.surf/cdn/users/creator/image/photo.png",
      name: "photo.png",
      mimeType: "image/png",
      size: 1,
    };
    let variantKey: string | undefined;
    const head = vi.fn(async (key: string) =>
      key === item.key
        ? { size: 12, etag: "original-version", httpMetadata: { contentType: "image/png" } }
        : key === variantKey
          ? { size: 6, httpMetadata: { contentType: "image/jpeg" } }
          : null,
    );
    const get = vi.fn(async () => ({ body: new Response(new Uint8Array(12)).body!, size: 12 }));
    const put = vi.fn(async (key: string) => {
      variantKey = key;
    });
    const output = vi.fn(async () => ({
      response: () =>
        new Response(new Uint8Array([0xff, 0xd8, 0, 0, 0, 0]), {
          headers: { "content-type": "image/jpeg" },
        }),
    }));
    globalThis.__env__ = {
      MEDIA_BUCKET: { head, get, put },
      IMAGES: { input: () => ({ output }) },
    } as unknown as Env;
    const optimized = await prepareSocialImageUrl(item, 8, ["image/jpeg"]);
    expect(optimized.key).toMatch(/^users\/creator\/social-variants\/[a-f0-9]+\.jpg$/);
    expect(optimized.size).toBe(6);
    expect(new URL(optimized.url).searchParams.get("original")).toBe("1");
    expect(item.key).toBe("users/creator/image/photo.png");
    expect(put).toHaveBeenCalledOnce();
    expect(put.mock.calls[0][0]).not.toBe(item.key);
    const reel = buildInstagramMediaParams(
      "Reel with a custom cover",
      { url: "https://bento.surf/cdn/users/creator/video/reel.mp4", mimeType: "video/mp4" },
      { cover: optimized },
    );
    expect(reel.get("cover_url")).toBe(optimized.url);
    expect(new URL(reel.get("cover_url")!).searchParams.get("original")).toBe("1");
    await expect(prepareSocialImageUrl(item, 8, ["image/jpeg"])).resolves.toEqual(optimized);
    expect(output).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledOnce();
  });

  it.each(["carousel", "custom cover"])(
    "serves a valid JPEG %s as original bytes even when its old URL requested WebP resizing",
    async (destination) => {
      const item = {
        key: "users/creator/image/carousel.jpg",
        url: "https://bento.surf/cdn/users/creator/image/carousel.jpg?w=640",
        name: "carousel.jpg",
        mimeType: "image/jpeg",
        size: 500_000,
      };
      const input = vi.fn();
      globalThis.__env__ = {
        MEDIA_BUCKET: {
          head: vi
            .fn()
            .mockResolvedValue({ size: 500_000, httpMetadata: { contentType: "image/jpeg" } }),
        },
        IMAGES: { input },
      } as unknown as Env;
      const prepared = await prepareSocialImageUrl(item, 8 * 1024 * 1024, ["image/jpeg"]);
      expect(new URL(prepared.url).search).toBe("?original=1");
      expect(prepared.mimeType).toBe("image/jpeg");
      const params =
        destination === "custom cover"
          ? buildInstagramMediaParams(
              "Reel",
              { url: "https://bento.surf/reel.mp4", mimeType: "video/mp4" },
              { cover: prepared },
            )
          : buildInstagramMediaParams("Carousel image", prepared);
      expect(params.get(destination === "custom cover" ? "cover_url" : "image_url")).toBe(
        prepared.url,
      );
      expect(input).not.toHaveBeenCalled();
    },
  );
});

describe("TikTok photo sizing", () => {
  function jpeg(width: number, height: number) {
    return Uint8Array.from([
      255,
      216,
      255,
      224,
      0,
      4,
      0,
      0,
      255,
      192,
      0,
      11,
      8,
      height >> 8,
      height,
      width >> 8,
      width,
      1,
      1,
      17,
      0,
      255,
      217,
    ]);
  }
  const item = {
    key: "users/creator/image/slide.jpg",
    url: "https://bento.surf/cdn/users/creator/image/slide.jpg",
    name: "slide.jpg",
    mimeType: "image/jpeg",
    size: 23,
  };
  const prepare = () => prepareSocialImageUrl(item, 20 * 1024 ** 2, ["image/jpeg"], "tiktok");
  function setup(source: Uint8Array, output = source) {
    const stored = new Map<string, Uint8Array>([[item.key, source]]);
    const transform = vi.fn(() => ({
      output: async () => ({
        response: () =>
          new Response(output as BodyInit, { headers: { "content-type": "image/jpeg" } }),
      }),
    }));
    const put = vi.fn(async (key: string, bytes: Uint8Array) => stored.set(key, bytes));
    globalThis.__env__ = {
      MEDIA_BUCKET: {
        head: async (key: string) =>
          stored.has(key)
            ? {
                size: stored.get(key)!.length,
                etag: "v1",
                httpMetadata: { contentType: "image/jpeg" },
              }
            : null,
        get: async () => ({ body: new Response(source as BodyInit).body, size: source.length }),
        put,
      },
      IMAGES: { input: () => ({ transform }) },
    } as unknown as Env;
    return { transform, put };
  }
  it.each([
    [1440, 1800, 1080, 1350],
    [2400, 1350, 1920, 1080],
    [1600, 1600, 1080, 1080],
    [900, 2400, 720, 1920],
  ])("fits %i × %i inside 1080p and caches only the TikTok copy", async (w, h, outW, outH) => {
    const { transform, put } = setup(jpeg(w, h), jpeg(outW, outH));
    const result = await prepare();
    expect(transform).toHaveBeenCalledWith({
      width: w > h ? 1920 : 1080,
      height: w > h ? 1080 : 1920,
      fit: "scale-down",
    });
    expect(result.key).not.toBe(item.key);
    expect(result.url).toContain("?original=1");
    expect(await prepare()).toEqual(result);
    expect(transform).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledOnce();
    expect((await prepareSocialImageUrl(item, 20 * 1024 ** 2, ["image/jpeg"])).key).toBe(item.key);
  });
  it.each([
    [1080, 1920],
    [1920, 1080],
    [600, 600],
  ])("keeps compliant %i × %i JPEGs untouched", async (w, h) => {
    const { transform, put } = setup(jpeg(w, h));
    expect((await prepare()).key).toBe(item.key);
    expect(transform).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
  it("rejects an oversized transform without caching it", async () => {
    const { put } = setup(jpeg(1440, 1800));
    await expect(prepare()).rejects.toMatchObject({ code: "invalid_type" });
    expect(put).not.toHaveBeenCalled();
  });
});

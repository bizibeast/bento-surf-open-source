import { afterEach, describe, expect, it, vi } from "vitest";
import {
  publishInstagram,
  publishThreads,
  finishThreads,
  publishLinkedIn,
  publishFacebook,
  publishTikTok,
  publishX,
  publishYouTube,
} from "./social-publisher.server";
import {
  schedulerMediaCompatibility,
  socialPostInputSchema,
  validatePostForProviders,
  type SocialProvider,
} from "./social-scheduler";

const photos = Array.from({ length: 36 }, (_, i) => ({
  key: `users/owner/image/${i}.jpg`,
  name: `${i}.jpg`,
  url: `https://bento.surf/${i}.jpg`,
  mimeType: "image/jpeg",
  size: 3,
}));
const limits = [
  ["instagram", 20],
  ["threads", 20],
  ["tiktok", 35],
  ["linkedin", 20],
  ["twitter", 20],
  ["facebook", 10],
] as const;
const settings = { tiktok: { privacyLevel: "SELF_ONLY" } };

afterEach(() => vi.unstubAllGlobals());

describe("platform photo limits", () => {
  it.each(limits)("accepts the full %s batch of %i and rejects one extra", (provider, limit) => {
    expect(schedulerMediaCompatibility([provider]).maxMedia).toBe(limit);
    expect(
      validatePostForProviders("Photos", photos.slice(0, limit), [provider], "", settings),
    ).toEqual({});
    expect(
      validatePostForProviders("Photos", photos.slice(0, limit + 1), [provider], "", settings)[
        provider
      ],
    ).toMatch(new RegExp(String(limit)));
  });

  it("preserves a 35-photo destination-free draft and enforces shared destination limits", () => {
    const draft = {
      body: "Photos",
      media: photos.slice(0, 35),
      connectionIds: [],
      scheduledAt: null,
      asDraft: true,
    };
    expect(socialPostInputSchema.parse(draft).media).toEqual(draft.media);
    expect(socialPostInputSchema.safeParse({ ...draft, media: photos }).success).toBe(false);
    expect(schedulerMediaCompatibility([]).maxMedia).toBe(35);
    expect(
      schedulerMediaCompatibility(["instagram", "threads", "linkedin", "twitter", "tiktok"])
        .maxMedia,
    ).toBe(20);
    expect(schedulerMediaCompatibility(["facebook", "tiktok"]).maxMedia).toBe(10);
    expect(schedulerMediaCompatibility(["youtube", "tiktok"]).allowedKinds).toEqual(["video"]);
  });

  it.each(["youtube", "reddit"] as SocialProvider[])(
    "rejects photos for %s instead of dropping them",
    (provider) => {
      expect(
        validatePostForProviders("Photos", photos.slice(0, 10), [provider], "Title")[provider],
      ).toBeTruthy();
      expect(schedulerMediaCompatibility([provider]).allowedKinds).not.toContain("image");
    },
  );

  it.each(limits)(
    "blocks oversized %s batches in the worker before any request",
    async (provider, limit) => {
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      const media = photos.slice(0, limit + 1);
      const publish = {
        instagram: () => publishInstagram("user", "token", "Photos", media),
        threads: () => publishThreads("user", "token", "Photos", media),
        facebook: () => publishFacebook("user", "token", "Photos", media),
        linkedin: () => publishLinkedIn("user", "token", "Photos", media),
        twitter: () => publishX("token", "Photos", media, "", {}, {}),
        tiktok: () => publishTikTok("token", "Photos", media, settings.tiktok),
      }[provider];
      await expect(publish()).rejects.toMatchObject({ retryable: false });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("rejects a YouTube photo carousel before starting a video upload", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      publishYouTube("token", "Title", "Photos", photos.slice(0, 10), {}, {}),
    ).rejects.toMatchObject({ retryable: false });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("complete ordered carousels", () => {
  it("includes all 20 Instagram containers in order", async () => {
    const bodies: URLSearchParams[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        bodies.push(init.body as URLSearchParams);
        return Response.json({ id: String(bodies.length) });
      }),
    );
    await publishInstagram("user", "token", "Photos", photos.slice(0, 20));
    expect(bodies).toHaveLength(21);
    expect(bodies.slice(0, 20).map((p) => p.get("image_url"))).toEqual(
      photos.slice(0, 20).map((p) => p.url),
    );
    expect(bodies[20].get("children")).toBe(
      Array.from({ length: 20 }, (_, i) => String(i + 1)).join(","),
    );
  });

  it("does not create an Instagram parent when the eleventh image has no receipt", async () => {
    const bodies: URLSearchParams[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        bodies.push(init.body as URLSearchParams);
        return Response.json(bodies.length === 11 ? {} : { id: String(bodies.length) });
      }),
    );
    await expect(
      publishInstagram("user", "token", "Photos", photos.slice(0, 20)),
    ).rejects.toMatchObject({ code: "invalid_response" });
    expect(bodies).toHaveLength(11);
    expect(bodies.every((p) => p.get("is_carousel_item") === "true")).toBe(true);
  });

  it("waits for all 20 Threads images before publishing the complete ordered parent", async () => {
    const bodies: URLSearchParams[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, init) => {
        if (init.method === "GET") return Response.json({ status: "FINISHED" });
        bodies.push(init.body as URLSearchParams);
        return Response.json({
          id: String(url).endsWith("threads_publish") ? "published" : String(bodies.length),
        });
      }),
    );
    const start = await publishThreads("user", "token", "Photos", photos.slice(0, 20));
    expect(bodies.map((p) => p.get("image_url"))).toEqual(photos.slice(0, 20).map((p) => p.url));
    const parent = await finishThreads("user", start.id, "token", "Photos");
    expect(bodies[20].get("children")).toBe(
      Array.from({ length: 20 }, (_, i) => String(i + 1)).join(","),
    );
    expect(await finishThreads("user", parent.id, "token", "Photos")).toEqual({ id: "published" });
    expect(bodies).toHaveLength(22);
  });

  it("uploads all 20 LinkedIn images and submits their IDs in source order", async () => {
    let initialized = 0;
    const downloaded: string[] = [];
    let payload: { content: { multiImage: { images: { id: string }[] } } } | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input, init) => {
        const url = String(input);
        if (url.includes("images?action=initializeUpload")) {
          initialized++;
          return Response.json({
            value: {
              uploadUrl: `https://upload.test/${initialized}`,
              image: `urn:li:image:${initialized}`,
            },
          });
        }
        if (url.startsWith("https://bento.surf/")) {
          downloaded.push(url);
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "image/jpeg" },
          });
        }
        if (url.startsWith("https://upload.test/")) return new Response(null, { status: 201 });
        expect(url).toBe("https://api.linkedin.com/rest/posts");
        payload = JSON.parse(init.body);
        return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:99" } });
      }),
    );
    await publishLinkedIn("urn:li:person:1", "token", "Photos", photos.slice(0, 20));
    expect(downloaded).toEqual(photos.slice(0, 20).map((p) => p.url));
    expect(payload!.content.multiImage.images.map((item: { id: string }) => item.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `urn:li:image:${i + 1}`),
    );
  });

  it("sends all 35 TikTok photos in one request with the first image as cover", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(init.body) });
        return Response.json(
          String(url).includes("creator_info")
            ? { data: { privacy_level_options: ["SELF_ONLY"] } }
            : { data: { publish_id: "published" } },
        );
      }),
    );
    await publishTikTok("token", "Photos", photos.slice(0, 35), settings.tiktok);
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toMatch(/post\/publish\/content\/init/);
    expect(calls[1].body.source_info).toEqual({
      source: "PULL_FROM_URL",
      photo_cover_index: 0,
      photo_images: photos.slice(0, 35).map((p) => p.url),
    });
  });
});

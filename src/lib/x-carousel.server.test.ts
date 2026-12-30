import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishX } from "./social-publisher.server";
import { ProviderBudgetError, reserveProviderUsage } from "./provider-budget.server";
import {
  prepareSchedulerMediaFiles,
  schedulerMediaCompatibility,
  socialPostInputSchema,
  validatePostForProviders,
} from "./social-scheduler";

const photos = Array.from({ length: 21 }, (_, index) => ({
  key: `users/owner/image/${index + 1}.jpg`,
  url: `https://bento.surf/${index + 1}.jpg`,
  name: `${index + 1}.jpg`,
  mimeType: "image/jpeg",
  size: 3,
}));

describe("X photo carousels", () => {
  beforeEach(() => {
    vi.mocked(reserveProviderUsage).mockReset().mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input, init?: RequestInit) => {
        const url = String(input);
        const photo = photos.find((item) => item.url === url);
        if (photo)
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "image/jpeg", "content-length": "3" },
          });
        if (url === "https://api.x.com/2/media/upload") {
          const form = init!.body as FormData;
          expect(form.get("media_category")).toBe("tweet_image");
          const file = form.get("media") as File;
          return Response.json({ data: { id: file.name.replace(".jpg", "") } });
        }
        if (url === "https://api.x.com/2/tweets")
          return Response.json({ data: { id: "99" } }, { status: 201 });
        throw new Error(`Unexpected request: ${url}`);
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([5, 10, 20])(
    "preserves all %i photos from selection through the X create payload",
    async (count) => {
      const media = photos.slice(0, count);
      const compatibility = schedulerMediaCompatibility(["twitter"]);
      const files = media.map((photo) => ({ type: photo.mimeType, name: photo.name }));
      expect(
        prepareSchedulerMediaFiles(
          files,
          0,
          compatibility.maxMedia,
          compatibility.allowedKinds,
          compatibility.allowedMimeTypes,
        ),
      ).toEqual({
        accepted: files,
        rejectedCount: 0,
        overflowCount: 0,
      });
      const saved = socialPostInputSchema.parse({
        body: "Full carousel",
        media,
        connectionIds: [],
        scheduledAt: null,
        asDraft: true,
      });
      expect(saved.media).toEqual(media);
      expect(validatePostForProviders(saved.body, saved.media, ["twitter"])).toEqual({});
      await expect(publishX("token", saved.body, saved.media, "", {}, {})).resolves.toMatchObject({
        id: "99",
      });
      const calls = vi.mocked(fetch).mock.calls;
      expect(
        calls.filter(([url]) => photos.some((photo) => photo.url === url)).map(([url]) => url),
      ).toEqual(media.map((photo) => photo.url));
      const creates = calls.filter(([url]) => url === "https://api.x.com/2/tweets");
      expect(creates).toHaveLength(1);
      expect(JSON.parse(String(creates[0][1]?.body))).toEqual({
        text: "Full carousel",
        media: { media_ids: media.map((_, index) => String(index + 1)) },
      });
      expect(reserveProviderUsage).toHaveBeenCalledExactlyOnceWith("x_write_actions");
    },
  );

  it("rejects 21 photos before uploading or publishing", async () => {
    expect(
      socialPostInputSchema.safeParse({
        body: "Too many",
        media: photos,
        connectionIds: [],
        scheduledAt: null,
        asDraft: true,
      }).success,
    ).toBe(true);
    expect(validatePostForProviders("Too many", photos, ["twitter"]).twitter).toMatch(/20/);
    await expect(publishX("token", "Too many", photos, "", {}, {})).rejects.toMatchObject({
      code: "media_limit",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("retains other destination limits when cross-posting", () => {
    expect(
      validatePostForProviders("Carousel", photos.slice(0, 10), [
        "twitter",
        "instagram",
        "threads",
        "facebook",
      ]),
    ).toEqual({});
    const errors = validatePostForProviders("Carousel", photos.slice(0, 20), [
      "twitter",
      "instagram",
      "threads",
      "facebook",
    ]);
    expect(errors.twitter).toBeUndefined();
    expect(errors.instagram).toBeUndefined();
    expect(errors.threads).toBeUndefined();
    expect(errors.facebook).toMatch(/10/);
  });

  it.each([
    [{ ...photos[0], mimeType: "image/gif" }, photos[1]],
    [
      { ...photos[0], mimeType: "image/gif" },
      { ...photos[1], mimeType: "image/gif" },
    ],
    [{ ...photos[0], mimeType: "video/mp4" }, photos[1]],
    [
      { ...photos[0], mimeType: "video/mp4" },
      { ...photos[1], mimeType: "video/mp4" },
    ],
  ])("still rejects invalid mixed media or multiple videos/GIFs: %j", async (...media) => {
    expect(validatePostForProviders("Invalid media", media, ["twitter"]).twitter).toBeTruthy();
    await expect(publishX("token", "Invalid media", media, "", {}, {})).rejects.toMatchObject({
      retryable: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["missing receipt", "failed download"])(
    "never publishes only the first four when the fifth image has a %s",
    async (failure) => {
      const original = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (url, init) => {
        if (failure === "failed download" && url === photos[4].url)
          return new Response("Unavailable", { status: 404 });
        if (
          failure === "missing receipt" &&
          String(url).endsWith("/media/upload") &&
          ((init!.body as FormData).get("media") as File).name === photos[4].name
        )
          return Response.json({ data: {} });
        return original(url, init);
      });
      await expect(
        publishX("token", "Full carousel", photos.slice(0, 10), "", {}, {}),
      ).rejects.toThrow();
      expect(
        vi.mocked(fetch).mock.calls.some(([url]) => url === "https://api.x.com/2/tweets"),
      ).toBe(false);
      expect(reserveProviderUsage).not.toHaveBeenCalled();
    },
  );

  it("cannot create a carousel when the existing paid write budget is exhausted", async () => {
    vi.mocked(reserveProviderUsage).mockRejectedValueOnce(
      new ProviderBudgetError("x_write_actions"),
    );
    await expect(
      publishX("token", "Full carousel", photos.slice(0, 10), "", {}, {}),
    ).rejects.toMatchObject({ code: "budget_exhausted" });
    expect(vi.mocked(fetch).mock.calls.some(([url]) => url === "https://api.x.com/2/tweets")).toBe(
      false,
    );
  });
});

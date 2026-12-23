import { afterEach, describe, expect, it, vi } from "vitest";
import { finishThreads, publishFacebook, publishThreads } from "./social-publisher.server";
import {
  schedulerMediaCompatibility,
  validatePostForProviders,
  SOCIAL_PROVIDER_DEFINITIONS,
} from "./social-scheduler";

const photos = Array.from({ length: 10 }, (_, i) => ({
  key: i + ".jpg",
  url: "https://bento.surf/" + i + ".jpg",
  name: i + ".jpg",
  mimeType: "image/jpeg",
  size: 100,
}));
const video = { ...photos[0], mimeType: "video/mp4" };
function mockMeta(...responses: object[]) {
  const calls: { path: string; params: URLSearchParams }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    calls.push({ path: new URL(String(input)).pathname, params: init?.body as URLSearchParams });
    const data = responses.shift();
    if (!data) throw new Error("Unexpected Meta request");
    return Response.json(data);
  });
  return calls;
}
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Meta multi-image posts", () => {
  it("allows a full batch for both networks, retaining the shared destination limit", () => {
    expect(schedulerMediaCompatibility(["facebook", "threads"]).maxMedia).toBe(10);
    expect(schedulerMediaCompatibility(["facebook", "threads", "twitter"]).maxMedia).toBe(10);
    expect(validatePostForProviders("caption", photos, ["facebook", "threads"])).toEqual({});
  });
  it.each(["facebook", "threads"] as const)(
    "rejects invalid batches in the scheduler and worker for %s",
    async (provider) => {
      const publish = provider === "facebook" ? publishFacebook : publishThreads;
      const calls = mockMeta();
      for (const media of [
        Array.from({ length: SOCIAL_PROVIDER_DEFINITIONS[provider].maxMedia + 1 }, () => photos[0]),
        [video, photos[0]],
        [video, video],
      ]) {
        expect(validatePostForProviders("caption", media, [provider])[provider]).toBeTruthy();
        await expect(publish("user", "token", "caption", media)).rejects.toMatchObject({
          code: "invalid_media",
        });
      }
      expect(calls).toHaveLength(0);
    },
  );
  it("publishes all staged photos in order in a single Facebook feed post", async () => {
    const calls = mockMeta(...photos.map((_, i) => ({ id: String(i + 100) })), { id: "page_42" });
    expect(await publishFacebook("page", "token", "caption", photos)).toMatchObject({
      id: "page_42",
    });
    expect(calls).toHaveLength(11);
    const feed = calls[10];
    expect(feed.path).toMatch(/page\/feed$/);
    expect(feed.params.get("message")).toBe("caption");
    photos.forEach((photo, i) => {
      expect(calls[i].path).toMatch(/page\/photos$/);
      expect(calls[i].params.get("published")).toBe("false");
      expect(calls[i].params.get("url")).toBe(photo.url);
      expect(feed.params.get(`attached_media[${i}]`)).toBe(
        JSON.stringify({ media_fbid: String(i + 100) }),
      );
    });
  });
  it("never posts a partial Facebook batch when an upload lacks an ID", async () => {
    const calls = mockMeta({ id: "123" }, {});
    await expect(publishFacebook("page", "token", "caption", photos)).rejects.toMatchObject({
      code: "invalid_response",
    });
    expect(calls.every((c) => c.path.endsWith("/photos"))).toBe(true);
  });
  it("waits for every Threads child and the parent before publishing once", async () => {
    const ready = { status: "FINISHED" };
    const calls = mockMeta(
      { id: "11" },
      { id: "22" },
      ready,
      { status: "IN_PROGRESS" },
      ready,
      ready,
      { id: "33" },
      ready,
      { id: "44" },
    );
    const start = await publishThreads("user", "token", "caption", photos.slice(0, 2));
    for (const i of [0, 1]) {
      expect(calls[i].params.get("is_carousel_item")).toBe("true");
      expect(calls[i].params.get("image_url")).toBe(photos[i].url);
      expect(calls[i].params.has("text")).toBe(false);
    }
    const resume = (id: string) => finishThreads("user", id, "token", "caption");
    expect(await resume(start.id)).toEqual(start);
    expect(calls).toHaveLength(4);
    const parent = await resume(start.id);
    expect(parent).toEqual({ id: "33", pending: true });
    expect(Object.fromEntries(calls[6].params)).toMatchObject({
      children: "11,22",
      media_type: "CAROUSEL",
      text: "caption",
    });
    expect(await resume(parent.id)).toEqual({ id: "44" });
    expect(calls[8].path).toMatch(/user\/threads_publish$/);
    expect(calls[8].params.get("creation_id")).toBe("33");
  });
  it("stops before creating a carousel if a child fails processing", async () => {
    const calls = mockMeta({ id: "11" }, { id: "22" }, { status: "FINISHED" }, { status: "ERROR" });
    const start = await publishThreads("user", "token", "caption", photos.slice(0, 2));
    await expect(finishThreads("user", start.id, "token", "caption")).rejects.toMatchObject({
      code: "container_error",
    });
    expect(calls).toHaveLength(4);
  });
  it("keeps single photos on the direct publishing paths", async () => {
    const calls = mockMeta({ post_id: "page_1" }, { id: "11" });
    await publishFacebook("page", "token", "caption", [photos[0]]);
    await publishThreads("user", "token", "caption", [photos[0]]);
    expect(calls[0].params.get("caption")).toBe("caption");
    expect(calls[0].params.has("published")).toBe(false);
    expect(calls[1].params.get("media_type")).toBe("IMAGE");
    expect(calls[1].params.get("text")).toBe("caption");
    expect(calls[1].params.has("is_carousel_item")).toBe(false);
  });
  it("does not report success without confirmation of the final post", async () => {
    mockMeta({ id: "1" }, { id: "2" }, {}, { status: "FINISHED" }, {});
    await expect(
      publishFacebook("page", "token", "caption", photos.slice(0, 2)),
    ).rejects.toMatchObject({ code: "outcome_unknown" });
    await expect(finishThreads("user", "33", "token", "caption")).rejects.toMatchObject({
      code: "outcome_unknown",
    });
  });
});

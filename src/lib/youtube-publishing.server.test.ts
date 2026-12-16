import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      update: (v: unknown) => {
        mocks.update(v);
        return { eq: () => ({ eq: async () => ({ error: null }) }) };
      },
    }),
  },
}));
import { finishYouTubeAttachments } from "./youtube-publishing.server";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("YouTube post-upload attachments", () => {
  it("reconciles an accepted playlist write after an interrupted receipt without inserting again", async () => {
    const fetcher = vi.fn(async () => Response.json({ items: [{ id: "existing-playlist-item" }] }));
    vi.stubGlobal("fetch", fetcher);
    const target = { id: "target", idempotency_key: "cycle" };
    expect(
      await finishYouTubeAttachments("token", "video", { playlistIds: ["PLcreator"] }, target),
    ).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(mocks.update).toHaveBeenCalledWith({
      provider_settings: expect.objectContaining({ youtubeAttachmentReceipts: expect.any(Object) }),
    });
  });

  it("resumes saved attachments, bounds work per invocation and scopes receipts to each video", async () => {
    let inserts = 0;
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? Response.json({ id: `playlist-${++inserts}` })
        : Response.json({ items: [] }),
    );
    vi.stubGlobal("fetch", fetcher);
    const target: {
      id: string;
      idempotency_key: string;
      provider_settings?: Record<string, unknown>;
    } = { id: "target", idempotency_key: "cycle" };
    const settings = { playlistIds: ["PL1", "PL2", "PL3", "PL4", "PL5"] };
    expect(await finishYouTubeAttachments("token", "video", settings, target)).toBe(false);
    expect(inserts).toBe(4);
    expect(await finishYouTubeAttachments("token", "video", settings, target)).toBe(true);
    expect(inserts).toBe(5);
    expect(await finishYouTubeAttachments("token", "other-video", settings, target)).toBe(false);
    expect(inserts).toBe(9);
  });

  it("uploads timed captions with selected language, name and draft status", async () => {
    let captionBody: Blob | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          captionBody = init.body as Blob;
          return Response.json({ id: "caption-id" });
        }
        return Response.json({ items: [] });
      }),
    );
    const caption = {
      language: "hi",
      name: "Hindi captions",
      isDraft: true,
      content: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nनमस्ते",
    };
    await expect(
      finishYouTubeAttachments(
        "token",
        "video",
        { captions: [caption] },
        { id: "target", idempotency_key: "cycle" },
      ),
    ).resolves.toBe(true);
    const payload = await captionBody!.text();
    expect(payload).toContain('"language":"hi"');
    expect(payload).toContain('"isDraft":true');
    expect(payload).toContain(caption.content);
  });
});

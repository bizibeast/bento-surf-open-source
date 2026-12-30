import { afterEach, describe, expect, it, vi } from "vitest";

const { checkpoints } = vi.hoisted(() => ({ checkpoints: [] as Record<string, unknown>[] }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      update: (values: Record<string, unknown>) => {
        checkpoints.push(values);
        return { eq: () => ({ eq: async () => ({ error: null }) }) };
      },
    }),
  },
}));
import { publishYouTube } from "./social-publisher.server";

const media = {
  key: "video.mp4",
  url: "https://bento.surf/video.mp4",
  name: "video.mp4",
  mimeType: "video/mp4",
  size: 1,
};
const location = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test-session";
afterEach(() => {
  vi.unstubAllGlobals();
  checkpoints.length = 0;
});

describe("YouTube bounded resumable video upload", () => {
  it("sends selected upload settings and notification choice to YouTube without forcing category or audience", async () => {
    let payload: Record<string, unknown> | undefined;
    let uploadUrl: URL | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === media.url)
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "video/mp4", "content-length": "3" },
          });
        if (url.includes("uploadType=resumable")) {
          uploadUrl = new URL(url);
          payload = JSON.parse(String(init?.body));
          return new Response(null, { headers: { location } });
        }
        return Response.json({ id: "confirmed-video" });
      }),
    );
    await publishYouTube(
      "token",
      "Title",
      "Body",
      [media],
      {
        tags: ["creator", "video tips"],
        embeddable: false,
        notifySubscribers: false,
        hasPaidProductPlacement: false,
      },
      { id: "target", idempotency_key: "cycle" },
    );
    expect(payload).toEqual({
      snippet: { title: "Title", description: "Body", tags: ["creator", "video tips"] },
      status: { embeddable: false },
      paidProductPlacementDetails: { hasPaidProductPlacement: false },
    });
    expect(uploadUrl!.searchParams.get("part")).toBe("snippet,status,paidProductPlacementDetails");
    expect(uploadUrl!.searchParams.get("notifySubscribers")).toBe("false");
  });

  it("waits for Shorts processing and applies the thumbnail on the same video without re-uploading", async () => {
    const thumbnail = {
      key: "cover.jpg",
      url: "https://bento.surf/cover.jpg",
      name: "cover.jpg",
      mimeType: "image/jpeg",
      size: 4,
    };
    const target = { id: "target", idempotency_key: "cycle", remote_post_id: "confirmed-short" };
    let ready = false;
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("part=processingDetails"))
        return Response.json({
          items: [{ processingDetails: { processingStatus: ready ? "succeeded" : "processing" } }],
        });
      if (url === thumbnail.url)
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
          headers: { "content-type": "image/jpeg", "content-length": "4" },
        });
      if (url.includes("thumbnails/set"))
        return Response.json({ items: [{ high: { url: "https://i.ytimg.com/confirmed.jpg" } }] });
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetcher);
    const settings = { youtubeFormat: "short", thumbnail };
    await expect(publishYouTube("token", "Title", "Body", [], settings, target)).resolves.toEqual({
      id: "confirmed-short",
      pending: true,
    });
    expect(fetcher).toHaveBeenCalledOnce();
    ready = true;
    await expect(
      publishYouTube("token", "Title", "Body", [], settings, target),
    ).resolves.toMatchObject({ id: "confirmed-short", url: expect.stringContaining("shorts/") });
    expect(fetcher.mock.calls.some(([url]) => url.includes("uploadType=resumable"))).toBe(false);
  });

  it("does not poll forever after the processing deadline", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      publishYouTube(
        "token",
        "Title",
        "Body",
        [],
        {},
        { remote_post_id: "confirmed-short", processing_started_at: "2020-01-01T00:00:00Z" },
      ),
    ).rejects.toMatchObject({ code: "processing_timeout", retryable: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("confirms a custom thumbnail on the existing video without uploading another video", async () => {
    const thumbnail = {
      ...media,
      key: "cover.jpg",
      url: "https://bento.surf/cover.jpg",
      name: "cover.jpg",
      mimeType: "image/jpeg",
      size: 3,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === thumbnail.url
          ? new Response(new Uint8Array([1, 2, 3]), {
              headers: { "content-type": "image/jpeg", "content-length": "3" },
            })
          : Response.json({
              kind: "youtube#thumbnailSetResponse",
              items: [{ high: { url: "https://i.ytimg.com/vi/existing-video/hqdefault.jpg" } }],
            }),
      ),
    );
    await expect(
      publishYouTube(
        "token",
        "Title",
        "Body",
        [],
        { thumbnail },
        { remote_post_id: "existing-video" },
      ),
    ).resolves.toMatchObject({ id: "existing-video" });
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("uploadType=resumable")),
    ).toBe(false);
  });

  it("does not call a video complete when its requested thumbnail has no receipt", async () => {
    const thumbnail = {
      ...media,
      key: "cover.jpg",
      url: "https://bento.surf/cover.jpg",
      name: "cover.jpg",
      mimeType: "image/jpeg",
      size: 3,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === thumbnail.url
          ? new Response(new Uint8Array([1, 2, 3]), {
              headers: { "content-type": "image/jpeg", "content-length": "3" },
            })
          : Response.json({}),
      ),
    );
    await expect(
      publishYouTube(
        "token",
        "Title",
        "Body",
        [],
        { thumbnail },
        { remote_post_id: "existing-video" },
      ),
    ).rejects.toMatchObject({ code: "thumbnail_unconfirmed", retryable: true });
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("uploadType=resumable")),
    ).toBe(false);
  });

  it("requires an explicit title instead of clipping the description into one", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(
      publishYouTube("token", "", "Keep all of my description", [media], {}, {}),
    ).rejects.toMatchObject({ code: "invalid_content", retryable: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not accept a completed response before the whole video was uploaded", async () => {
    const total = 3 * 1024 ** 2;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === media.url)
          return new Response(new Uint8Array(total), {
            headers: { "content-type": "video/mp4", "content-length": String(total) },
          });
        if (url.includes("uploadType=resumable"))
          return new Response(null, { headers: { location } });
        return Response.json({ id: "premature-video" });
      }),
    );
    await expect(
      publishYouTube("token", "Title", "Body", [media], {}, { id: "target" }),
    ).rejects.toMatchObject({ code: "upload_completion_unconfirmed", retryable: false });
    expect(checkpoints.some((checkpoint) => checkpoint.remote_post_id)).toBe(false);
  });

  it("keeps a confirmed video ID when thumbnail work fails, so retry cannot upload it again", async () => {
    const target: Record<string, unknown> = { id: "target", idempotency_key: "cycle" };
    const thumbnail = {
      key: "cover.jpg",
      url: "https://bento.surf/cover.jpg",
      name: "cover.jpg",
      mimeType: "image/jpeg",
      size: 3,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === media.url)
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "video/mp4", "content-length": "3" },
          });
        if (url === thumbnail.url)
          return new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "image/jpeg", "content-length": "3" },
          });
        if (url.includes("uploadType=resumable"))
          return new Response(null, { headers: { location } });
        if (url.includes("thumbnails/set")) return new Response(null, { status: 503 });
        return Response.json({ id: "confirmed-video" });
      }),
    );
    await expect(
      publishYouTube("token", "Title", "Body", [media], { thumbnail }, target),
    ).rejects.toMatchObject({ status: 503 });
    expect(target.remote_post_id).toBe("confirmed-video");
    expect(target.upload_session_url).toBeNull();
    const callsBefore = vi.mocked(fetch).mock.calls.length;
    await expect(
      publishYouTube("token", "Title", "Body", [media], { thumbnail }, target),
    ).rejects.toMatchObject({ status: 503 });
    expect(
      vi
        .mocked(fetch)
        .mock.calls.slice(callsBefore)
        .some(([url]) => String(url).includes("uploadType=resumable")),
    ).toBe(false);
  });

  it("does not start a new video when the previous upload session expires with an uncertain result", async () => {
    const fetcher = vi.fn(async (url: string) =>
      url === media.url
        ? new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "video/mp4", "content-length": "3" },
          })
        : new Response(null, { status: 404 }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      publishYouTube(
        "token",
        "Title",
        "Body",
        [media],
        {},
        { id: "target", upload_session_url: location },
      ),
    ).rejects.toMatchObject({ code: "upload_session_expired", retryable: false });
    expect(fetcher.mock.calls.some(([url]) => url.includes("uploadType=resumable"))).toBe(false);
  });

  it("streams the reported 156 MB file without buffering it and uses actual stored size", async () => {
    const total = 156_581_249;
    let sourceBytes = 0,
      received = 0,
      inits = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === media.url) {
        const start = Number(
          new Headers(init?.headers).get("range")?.match(/bytes=(\d+)-/)?.[1] || 0,
        );
        sourceBytes = start;
        const response = new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sourceBytes === total) {
                controller.close();
                return;
              }
              const count = Math.min(1024 ** 2, total - sourceBytes);
              controller.enqueue(new Uint8Array(count));
              sourceBytes += count;
            },
          }),
          {
            status: start ? 206 : 200,
            headers: {
              "content-type": "video/mp4",
              "content-length": String(total - start),
              ...(start ? { "content-range": `bytes ${start}-${total - 1}/${total}` } : {}),
            },
          },
        );
        response.arrayBuffer = vi.fn(() => {
          throw new Error("Must not buffer the video");
        });
        return response;
      }
      if (url.includes("uploadType=resumable")) {
        inits += 1;
        expect((init?.headers as Record<string, string>)["X-Upload-Content-Length"]).toBe(
          String(total),
        );
        return new Response(null, { headers: { location } });
      }
      expect(url).toBe(location);
      if ((init?.headers as Record<string, string>)["Content-Range"] === `bytes */${total}`) {
        return new Response(null, { status: 308, headers: { range: `bytes=0-${received - 1}` } });
      }
      const chunk = init!.body as Uint8Array;
      expect(chunk.byteLength).toBeLessThanOrEqual(2 * 1024 ** 2);
      expect((init?.headers as Record<string, string>)["Content-Range"]).toBe(
        `bytes ${received}-${received + chunk.byteLength - 1}/${total}`,
      );
      received += chunk.byteLength;
      return received === total
        ? Response.json({ id: "video-1" })
        : new Response(null, { status: 308, headers: { range: `bytes=0-${received - 1}` } });
    });
    const target: Record<string, unknown> = { id: "target", idempotency_key: "cycle" };
    let result: { id: string; pending?: boolean };
    let invocations = 0;
    do {
      const before = received;
      result = await publishYouTube("token", "Title", "Body", [media], {}, target);
      expect(received - before).toBeLessThanOrEqual(32 * 1024 ** 2);
      for (const checkpoint of checkpoints) Object.assign(target, checkpoint);
      invocations += 1;
    } while (result.pending && invocations < 8);
    expect(result).toMatchObject({ id: "video-1" });
    expect(invocations).toBe(5);
    expect(inits).toBe(1);
    expect(received).toBe(total);
    expect(checkpoints.at(-1)).toMatchObject({
      remote_post_id: "video-1",
      upload_byte_offset: total,
      upload_session_url: null,
    });
  }, 20_000);

  it("resumes from Google's acknowledged bytes when the local checkpoint is stale", async () => {
    const uploaded: number[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === media.url)
        return new Response(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8]), {
          headers: { "content-type": "video/mp4", "content-length": "9" },
        });
      expect(url).toBe(location);
      if ((init?.headers as Record<string, string>)["Content-Range"] === "bytes */9")
        return new Response(null, { status: 308, headers: { range: "bytes=0-2" } });
      expect((init?.headers as Record<string, string>)["Content-Range"]).toBe("bytes 3-8/9");
      uploaded.push(...(init!.body as Uint8Array));
      return Response.json({ id: "video-2" });
    });
    await expect(
      publishYouTube(
        "token",
        "Title",
        "Body",
        [media],
        {},
        { id: "target", upload_session_url: location, upload_byte_offset: 8 },
      ),
    ).resolves.toMatchObject({ id: "video-2" });
    expect(uploaded).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it("recovers the completed video after a final-response timeout without publishing it again", async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === media.url)
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "video/mp4", "content-length": "3" },
        });
      expect(url).toBe(location);
      expect(init?.body).toBeUndefined();
      return Response.json({ id: "already-created" });
    });
    vi.stubGlobal("fetch", fetcher);
    await expect(
      publishYouTube(
        "token",
        "Title",
        "Body",
        [media],
        {},
        { id: "target", upload_session_url: location },
      ),
    ).resolves.toMatchObject({ id: "already-created" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("withholds the final segment for truncated or overlong source streams", async () => {
    for (const bytes of [new Uint8Array(5), new Uint8Array(7)]) {
      const fetcher = vi.fn(async (url: string) => {
        if (url === media.url)
          return new Response(bytes, {
            headers: { "content-type": "video/mp4", "content-length": "6" },
          });
        if (url.includes("uploadType=resumable"))
          return new Response(null, { headers: { location } });
        throw new Error("Must not send a final segment");
      });
      vi.stubGlobal("fetch", fetcher);
      await expect(
        publishYouTube("token", "Title", "Body", [media], {}, { id: "target" }),
      ).rejects.toMatchObject({ code: "media_unavailable", retryable: true });
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
  });

  it("rejects an invalid saved upload URL before sending provider credentials", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(new Uint8Array(6), {
          headers: { "content-type": "video/mp4", "content-length": "6" },
        }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      publishYouTube(
        "token",
        "Title",
        "Body",
        [media],
        {},
        { id: "target", upload_session_url: "https://untrusted.example/upload" },
      ),
    ).rejects.toMatchObject({ code: "upload_session_invalid", retryable: false });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

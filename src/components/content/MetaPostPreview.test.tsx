import { expect, it, vi } from "vitest";
import { readMetaPreview } from "@/lib/meta-post-preview";

it.each([
  [
    "https://www.instagram.com/reel/Abcdef123",
    "instagram_oembed",
    '<blockquote class="instagram-media" data-instgrm-permalink="https://www.instagram.com/reel/Abcdef123/"></blockquote>',
    "https://www.instagram.com/reel/Abcdef123/embed/",
  ],
  [
    "https://www.facebook.com/creator/posts/123",
    "oembed_post",
    '<div class="fb-post" data-href="https://www.facebook.com/creator/posts/123"></div>',
    "https://www.facebook.com/plugins/post.php",
  ],
  [
    "https://www.facebook.com/creator/videos/123",
    "oembed_video",
    '<div class="fb-video" data-href="https://www.facebook.com/creator/videos/123"></div>',
    "https://www.facebook.com/plugins/video.php",
  ],
])("uses a tokenless official preview for %s", async (input, edge, html, frame) => {
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    expect(new URL(String(url)).pathname).toBe("/v27.0/" + edge);
    expect(init?.credentials).toBe("omit");
    return Response.json({ html });
  });
  expect(await readMetaPreview(input, new AbortController().signal, fetcher)).toContain(frame);
});
it("rejects unrelated preview markup", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json({
      html: '<div class="fb-post" data-href="https://facebook.com/example/posts/2"></div>',
    }),
  );
  expect(
    await readMetaPreview(
      "https://facebook.com/example/posts/1",
      new AbortController().signal,
      fetcher,
    ),
  ).toBeNull();
});

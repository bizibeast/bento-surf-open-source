import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ProviderError } from "./social-provider-error";
import { youtubeUploadSettingsSchema } from "./youtube-settings";

async function youtubeRequest(token: string, url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(30_000) });
  if (!response.ok)
    throw new ProviderError(
      response.status === 403
        ? "YouTube denied playlist or caption access. Reconnect YouTube and approve video management access, then retry this destination."
        : "YouTube could not save the selected playlist or caption track. Retry this destination.",
      String(response.status),
      response.status === 429 || response.status >= 500,
      response.status,
    );
  return response.json() as Promise<{
    id?: string;
    items?: { id?: string; snippet?: { language?: string; name?: string } }[];
  }>;
}

/** Read before writes and checkpoint receipts to resume without duplicating attachments. */
export async function finishYouTubeAttachments(
  token: string,
  videoId: string,
  raw: Record<string, unknown>,
  target: { id: string; idempotency_key: string; provider_settings?: Record<string, unknown> },
) {
  const settings = youtubeUploadSettingsSchema.parse(raw);
  const receipts = {
    ...((target.provider_settings?.youtubeAttachmentReceipts || {}) as Record<string, string>),
  };
  let remaining = 4;
  const checkpoint = async (key: string, id: string | undefined) => {
    if (!id)
      throw new ProviderError(
        "YouTube did not confirm the playlist or caption. Bento will check the same video before retrying.",
        "attachment_unconfirmed",
        true,
      );
    receipts[key] = id;
    const providerSettings = { ...raw, youtubeAttachmentReceipts: receipts };
    const result = await (
      supabaseAdmin as unknown as {
        from: (table: string) => {
          update: (v: unknown) => {
            eq: (
              k: string,
              v: string,
            ) => { eq: (k: string, v: string) => Promise<{ error: unknown }> };
          };
        };
      }
    )
      .from("social_post_targets")
      .update({ provider_settings: providerSettings })
      .eq("id", target.id)
      .eq("idempotency_key", target.idempotency_key);
    if (result.error)
      throw new ProviderError(
        "YouTube attachment progress could not be saved. Bento will check it again.",
        "attachment_checkpoint_failed",
        true,
      );
    target.provider_settings = providerSettings;
  };
  for (const playlistId of settings.playlistIds || []) {
    const key = `playlist:${videoId}:${playlistId}`;
    if (receipts[key]) continue;
    if (remaining-- <= 0) return false;
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    url.search = new URLSearchParams({
      part: "id",
      playlistId,
      videoId,
      maxResults: "1",
    }).toString();
    const found = await youtubeRequest(token, url.toString());
    const result =
      found.items?.[0] ||
      (await youtubeRequest(
        token,
        "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } },
          }),
        },
      ));
    await checkpoint(key, result.id);
  }
  for (const [index, caption] of (settings.captions || []).entries()) {
    const key = `caption:${videoId}:${index}`;
    if (receipts[key]) continue;
    if (remaining-- <= 0) return false;
    const found = await youtubeRequest(
      token,
      `https://www.googleapis.com/youtube/v3/captions?part=snippet&videoId=${encodeURIComponent(videoId)}`,
    );
    const existing = found.items?.find(
      (item) =>
        item.snippet?.language === caption.language && (item.snippet?.name || "") === caption.name,
    );
    if (existing) {
      await checkpoint(key, existing.id);
      continue;
    }
    const boundary = `bento-${crypto.randomUUID()}`;
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify({
        snippet: {
          videoId,
          language: caption.language,
          name: caption.name,
          isDraft: caption.isDraft,
        },
      }),
      `\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
      caption.content,
      `\r\n--${boundary}--\r\n`,
    ]);
    const result = await youtubeRequest(
      token,
      "https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart",
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    await checkpoint(key, result.id);
  }
  return true;
}

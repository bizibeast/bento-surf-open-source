import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { accessTokenForConnection } from "./social-publisher.server";
import { requirePlanEntitlement } from "./plan.server";
import { enforceRequestRateLimit } from "./request-security.server";
import { SOCIAL_CONNECTION_COLUMNS } from "./large-table-columns";

type YouTubeConnection = { id: string; scopes?: string[]; provider_user_id: string };
type Item = {
  id: string;
  snippet?: { title?: string; name?: string; assignable?: boolean };
  brandingSettings?: { channel?: Record<string, unknown> };
};
async function connectionFor(userId: string, connectionId: string) {
  await requirePlanEntitlement(
    userId,
    "postScheduler",
    "YouTube publishing requires the Creator plan.",
  );
  await enforceRequestRateLimit("EXPENSIVE_API_RATE_LIMITER", "youtube-settings", userId);
  const { data, error } = await supabaseAdmin
    .from("social_connections")
    .select(SOCIAL_CONNECTION_COLUMNS)
    .eq("id", connectionId)
    .eq("user_id", userId)
    .eq("provider", "youtube")
    .eq("status", "active")
    .maybeSingle();
  if (error || !data) throw new Error("Reconnect YouTube before changing its settings.");
  return data as unknown as YouTubeConnection;
}

async function api(
  token: string,
  resource: string,
  parameters: Record<string, string>,
  init: RequestInit = {},
) {
  const response = await fetch(
    `https://www.googleapis.com/youtube/v3/${resource}?${new URLSearchParams(parameters)}`,
    {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok)
    throw new Error(
      response.status === 403
        ? "YouTube denied access. Reconnect and approve video management access."
        : "YouTube settings could not be loaded or saved. Please try again.",
    );
  return response.json() as Promise<{ items?: Item[]; nextPageToken?: string; id?: string }>;
}

export async function youtubeOptionsForUser(
  userId: string,
  data: { connectionId: string; regionCode?: string; pageToken?: string },
) {
  const connection = await connectionFor(userId, data.connectionId);
  const token = await accessTokenForConnection(connection);
  const [languages, regions, categories, playlists, channel] = await Promise.all([
    api(token, "i18nLanguages", { part: "snippet" }),
    api(token, "i18nRegions", { part: "snippet" }),
    data.regionCode
      ? api(token, "videoCategories", { part: "snippet", regionCode: data.regionCode })
      : Promise.resolve({ items: [] as Item[] }),
    api(token, "playlists", {
      part: "snippet",
      mine: "true",
      maxResults: "50",
      ...(data.pageToken ? { pageToken: data.pageToken } : {}),
    }),
    api(token, "channels", { part: "brandingSettings", mine: "true" }),
  ]);
  const choices = (items?: Item[]) =>
    (items || []).map((item) => ({
      id: item.id,
      title: item.snippet?.title || item.snippet?.name || item.id,
    }));
  return {
    languages: choices(languages.items),
    regions: choices(regions.items),
    categories: choices(categories.items?.filter((item) => item.snippet?.assignable)),
    playlists: choices(playlists.items),
    nextPageToken: playlists.nextPageToken || null,
    channelKeywords: String(channel.items?.[0]?.brandingSettings?.channel?.keywords || ""),
    canManage: Boolean(
      connection.scopes?.some((scope) =>
        [
          "https://www.googleapis.com/auth/youtube",
          "https://www.googleapis.com/auth/youtube.force-ssl",
        ].includes(scope),
      ),
    ),
  };
}

export const getYouTubeOptions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({
        connectionId: z.string().uuid(),
        regionCode: z
          .string()
          .regex(/^[A-Z]{2}$/)
          .optional(),
        pageToken: z.string().max(500).optional(),
      })
      .parse(input),
  )
  .handler(({ context, data }) => youtubeOptionsForUser(context.userId, data));

export async function saveYouTubeKeywordsForUser(
  userId: string,
  data: { connectionId: string; keywords: string },
) {
  const connection = await connectionFor(userId, data.connectionId);
  if (
    !connection.scopes?.some((scope) =>
      [
        "https://www.googleapis.com/auth/youtube",
        "https://www.googleapis.com/auth/youtube.force-ssl",
      ].includes(scope),
    )
  )
    throw new Error(
      "Reconnect YouTube and approve video management access before editing channel keywords.",
    );
  const token = await accessTokenForConnection(connection);
  const current = await api(token, "channels", { part: "brandingSettings", mine: "true" });
  const channel = current.items?.find((item) => item.id === connection.provider_user_id);
  if (!channel) throw new Error("The connected YouTube channel could not be verified.");
  // YouTube replaces writable parts: preserve all unrelated branding settings.
  const brandingSettings = {
    ...channel.brandingSettings,
    channel: { ...channel.brandingSettings?.channel, keywords: data.keywords },
  };
  const saved = await api(
    token,
    "channels",
    { part: "brandingSettings" },
    { method: "PUT", body: JSON.stringify({ id: channel.id, brandingSettings }) },
  );
  if (saved.id !== channel.id)
    throw new Error(
      "YouTube did not confirm the channel update. Reload its settings before trying again.",
    );
  return { saved: true };
}

export const saveYouTubeChannelKeywords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z.object({ connectionId: z.string().uuid(), keywords: z.string().max(500) }).parse(input),
  )
  .handler(({ context, data }) => saveYouTubeKeywordsForUser(context.userId, data));

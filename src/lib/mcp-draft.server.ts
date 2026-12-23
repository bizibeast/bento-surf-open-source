import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { mcpDraftMetadataSchema } from "./mcp-draft";
import { requirePlanEntitlement } from "./plan.server";
import { enforceRequestRateLimit } from "./request-security.server";
import { mediaBelongsToCreator } from "./social-scheduler.functions";
import { providerSettingsMedia, socialPostInputSchema } from "./social-scheduler";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}

/** One transaction saves the draft, destinations and retry receipt; no provider calls. */
export async function saveMcpDraftForUser(userId: string, input: unknown) {
  const data = socialPostInputSchema.parse(input);
  const metadata = mcpDraftMetadataSchema.parse(input);
  if (!data.asDraft || data.publishNow || data.scheduledAt || data.id)
    throw new Error(
      "This operation only creates unscheduled drafts. Edit or schedule by post ID separately.",
    );
  await requirePlanEntitlement(userId, "postScheduler", "Drafts require Creator.");
  await requirePlanEntitlement(userId, "mcpSocialAutomation", "MCP drafts require Creator.");
  await enforceRequestRateLimit("EXPENSIVE_API_RATE_LIMITER", "mcp-draft-save", userId);
  if (
    [...data.media, ...providerSettingsMedia(data.providerSettings)].some(
      (media) => !mediaBelongsToCreator(media, userId),
    )
  )
    throw new Error("Upload media through Bento before saving it.");
  const request = {
    ...data,
    contentKind: metadata.contentKind,
    evidence: metadata.evidence ?? {
      brainDocumentIds: [],
      brainSourceIds: [],
      analyticsPostIds: [],
    },
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonical(request))),
  );
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  // Optional for existing clients. New workflows always provide a stable key.
  const requestId = metadata.clientRequestId ?? crypto.randomUUID();
  // This release adds the RPC before the next generated Supabase type refresh.
  const client = supabaseAdmin as unknown as {
    rpc(
      name: "save_mcp_draft_atomic",
      args: Record<string, unknown>,
    ): Promise<{
      data: Array<{ saved_post_id: string; post_status: string; replayed: boolean }> | null;
      error: { code?: string } | null;
    }>;
  };
  const { data: saved, error } = await client.rpc("save_mcp_draft_atomic", {
    p_user_id: userId,
    p_request_id: requestId,
    p_request_hash: hash,
    p_body: data.body,
    p_title: data.title,
    p_media: data.media,
    p_timezone: data.timezone,
    p_connection_ids: [...new Set(data.connectionIds)],
    p_provider_settings: data.providerSettings,
    p_connection_overrides: data.connectionOverrides ?? {},
    p_content_kind: metadata.contentKind,
    p_evidence: request.evidence,
  });
  if (error || !saved?.[0]) {
    if (error?.code === "23505")
      throw new Error(
        "This clientRequestId already belongs to different draft content. Use a new ID.",
      );
    if (error?.code === "P0002")
      throw new Error(
        "The original draft was deleted. Use a new clientRequestId to create another.",
      );
    if (error?.code === "42501")
      throw new Error("A destination or evidence record is unavailable in this workspace.");
    throw new Error("The draft could not be saved. Retry with the same clientRequestId.");
  }
  const row = saved[0];
  return {
    id: String(row.saved_post_id),
    status: String(row.post_status),
    clientRequestId: requestId,
    replayed: Boolean(row.replayed),
    contentKind: metadata.contentKind,
    reviewUrl: `${process.env.VITE_APP_URL || "http://localhost:8080"}/post-scheduler?postId=${row.saved_post_id}`,
    note: "Review in Bento. Publishing readiness is checked when you schedule.",
  };
}

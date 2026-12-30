/* eslint-disable @typescript-eslint/no-explicit-any -- New service-role RPCs. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptServerSecret, encryptServerSecret } from "./secret-crypto.server";
import type { InstagramWebhookEvent } from "./instagram-auto-dm";
import type { InstagramDmQueueMessage } from "./instagram-auto-dm.server";

export function instagramDmDeferralExpiry(event: InstagramWebhookEvent) {
  const timestamp = event.occurredAt ? Date.parse(event.occurredAt) : NaN;
  // Live replies cannot safely wait for an unknown broadcast duration.
  if (!Number.isFinite(timestamp) || event.eventContext === "live_comment") return null;
  return new Date(
    Math.min(Date.now(), timestamp) + (event.eventType === "comment" ? 7 : 1) * 86400000,
  ).toISOString();
}

export async function deferInstagramDmEvent(input: {
  event: InstagramWebhookEvent;
  eventId: string;
  connectionId: string;
  automationId: string;
  runId: string | null;
  reason: string;
}) {
  const expiresAt = instagramDmDeferralExpiry(input.event);
  if (!expiresAt || Date.parse(expiresAt) <= Date.now()) return false;
  const encrypted = await encryptServerSecret(JSON.stringify(input.event), "social");
  const { error } = await (supabaseAdmin as any).rpc("defer_instagram_dm_event", {
    p_event_id: input.eventId,
    p_connection_id: input.connectionId,
    p_automation_id: input.automationId,
    p_run_id: input.runId,
    p_encrypted_event: encrypted,
    p_expires_at: expiresAt,
    p_reason: input.reason,
  });
  if (error) throw new Error("Unable to queue the message for later delivery.");
  return true;
}

export async function enqueueDeferredInstagramDms(queue?: Queue<InstagramDmQueueMessage>) {
  if (!queue) return;
  const { data, error } = await (supabaseAdmin as any).rpc("claim_due_instagram_dm_deferred");
  if (error) throw new Error("Unable to claim pending Instagram messages.");
  // A failed dispatch is recovered when its five-minute lease expires.
  for (const row of data || [])
    await queue.send({ kind: "instagram_dm_deferred", eventId: row.event_id });
}

export async function cleanupInstagramDmLinks() {
  const { error } = await (supabaseAdmin as any).rpc("cleanup_instagram_dm_links");
  if (error) throw new Error("Unable to clean up expired Instagram link analytics.");
}

export async function readDeferredInstagramDm(eventId: string) {
  const { data, error } = await (supabaseAdmin as any)
    .from("instagram_dm_deferred")
    .select("encrypted_event, due_at, expires_at, automation_id")
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) throw new Error("Unable to load the pending Instagram message.");
  if (!data || Date.parse(data.expires_at) <= Date.now() || Date.parse(data.due_at) > Date.now())
    return null;
  return {
    event: JSON.parse(
      await decryptServerSecret(data.encrypted_event, "social"),
    ) as InstagramWebhookEvent,
    automationId: String(data.automation_id),
  };
}

export async function finishDeferredInstagramDm(eventId: string) {
  const { error } = await (supabaseAdmin as any).rpc("finish_instagram_dm_deferred", {
    p_event_id: eventId,
  });
  if (error) throw new Error("Unable to finish the pending Instagram message.");
}

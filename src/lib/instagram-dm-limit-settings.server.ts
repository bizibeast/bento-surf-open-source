import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  instagramDmLimitInputSchema,
  instagramDmLimitReadInputSchema,
} from "./instagram-dm-limits";
import { requirePlanEntitlement } from "./plan.server";
import { enforceRequestRateLimit } from "./request-security.server";

type DeliveryStatus = {
  connection_id: string;
  hourly_limit: number;
  used_this_hour: number | string;
  queued: number | string;
  next_attempt_at: string | null;
};
type RpcResult<T> = PromiseLike<{ data: T | null; error: unknown }>;
// These service-only RPCs are not yet present in the generated client types.
const limitClient = supabaseAdmin as unknown as {
  rpc(
    name: "instagram_dm_delivery_status",
    args: { p_user_id: string },
  ): RpcResult<DeliveryStatus[]>;
  rpc(
    name: "set_instagram_dm_hourly_limit",
    args: {
      p_user_id: string;
      p_connection_id: string;
      p_hourly_limit: number;
    },
  ): RpcResult<number>;
};

const requireAutoDm = (userId: string) =>
  requirePlanEntitlement(
    userId,
    "instagramAutoDM",
    "Instagram Auto DMs are included with every Bento plan.",
  );

export async function readInstagramDmHourlyLimit(userId: string, input: unknown) {
  const { connectionId } = instagramDmLimitReadInputSchema.parse(input);
  await requireAutoDm(userId);
  await enforceRequestRateLimit("PUBLIC_API_RATE_LIMITER", "instagram-dm-limit-read", userId);
  // The service-only RPC restricts results to this owner's Instagram connections.
  const { data, error } = await limitClient.rpc("instagram_dm_delivery_status", {
    p_user_id: userId,
  });
  if (error) throw new Error("Unable to load the limit for this Instagram account.");
  const status = data?.find((row) => row.connection_id === connectionId);
  if (!status) throw new Error("Instagram connection not found.");
  return {
    connectionId,
    hourlyLimit: status.hourly_limit,
    usedThisHour: Number(status.used_this_hour || 0),
    queued: Number(status.queued || 0),
    nextAttemptAt: status.next_attempt_at || null,
  };
}

export async function writeInstagramDmHourlyLimit(userId: string, input: unknown) {
  const { connectionId, hourlyLimit } = instagramDmLimitInputSchema.parse(input);
  await requireAutoDm(userId);
  await enforceRequestRateLimit("PUBLIC_API_RATE_LIMITER", "instagram-dm-limit-write", userId);
  // Ownership, provider, range, locking and queue wake-up are enforced atomically by the RPC.
  const { data: savedLimit, error } = await limitClient.rpc("set_instagram_dm_hourly_limit", {
    p_user_id: userId,
    p_connection_id: connectionId,
    p_hourly_limit: hourlyLimit,
  });
  if (error || savedLimit !== hourlyLimit)
    throw new Error("Unable to save the limit for this Instagram account.");
  return { connectionId, hourlyLimit: savedLimit };
}

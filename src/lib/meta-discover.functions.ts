import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireContentWorkspace } from "./content-access.server";
import { enforceRequestRateLimit } from "./request-security.server";
import { decryptServerSecret } from "./secret-crypto.server";
import { canUseMetaDiscover } from "./meta-discover-access.server";
import { connectedMetaPosts } from "./content-discover-free-search.server";
import { SOCIAL_CONNECTION_LIST_LIMIT } from "./large-table-columns";

const platformSchema = z.enum(["Instagram", "Threads", "Facebook"]);
export const metaDiscoverAccounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => platformSchema.parse(input))
  .handler(async ({ context, data }) => {
    if (!canUseMetaDiscover(context.authUserId, context.userId)) return null;
    await requireContentWorkspace(context.userId, "discover");
    const result = await supabaseAdmin
      .from("social_connections")
      .select("id,provider_display_name")
      .eq("user_id", context.userId)
      .eq("provider", data === "Threads" ? "threads" : "facebook")
      .eq("status", "active")
      .eq("reauth_required", false)
      .limit(SOCIAL_CONNECTION_LIST_LIMIT);
    if (result.error) throw new Error("Could not load connected accounts.");
    return result.data.map((row) => ({ id: row.id, name: row.provider_display_name }));
  });

export const lookupMetaPosts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        platform: platformSchema,
        connectionId: z.string().uuid(),
        topic: z.string().trim().max(100),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    if (!canUseMetaDiscover(context.authUserId, context.userId))
      throw new Error("Search is unavailable.");
    await requireContentWorkspace(context.userId, "discover");
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "connected-meta-search",
      context.userId,
    );
    const { data: row, error } = await supabaseAdmin
      .from("social_connections")
      .select("provider_user_id,access_token,facebook_user_access_token")
      .eq("id", data.connectionId)
      .eq("user_id", context.userId)
      .eq("provider", data.platform === "Threads" ? "threads" : "facebook")
      .eq("status", "active")
      .eq("reauth_required", false)
      .maybeSingle();
    const encrypted =
      data.platform === "Instagram" ? row?.facebook_user_access_token : row?.access_token;
    if (error || !row || !encrypted) throw new Error("Please reconnect the account and retry.");
    try {
      const posts = await connectedMetaPosts(
        data.platform,
        row.provider_user_id,
        await decryptServerSecret(encrypted, "social"),
        data.topic,
      );
      return posts.map((post) => ({
        url: post.canonicalUrl,
        media: post.media || [],
        mediaType: post.mediaType || null,
        poster: post.thumbnailUrl || null,
        author: post.author || null,
        avatar: post.authorAvatarUrl || null,
        text: post.summary || post.title,
        date: post.publishedAt,
        likes: post.stats?.likes ?? null,
        comments: post.stats?.comments ?? null,
      }));
    } catch {
      throw new Error(
        data.platform === "Instagram"
          ? "Check the Page’s linked professional Instagram account and Facebook authorization, then retry."
          : "Check the account authorization and retry. Meta may be temporarily unavailable.",
      );
    }
  });

import { operation, market } from "./meta-operation";
import { MetaResponseError, manageConnectedPosts, trendingTopics } from "./meta-management.server";

import { requirePlanEntitlement } from "./plan.server";
export const schedulerMetaAccounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!canUseMetaDiscover(context.authUserId, context.userId)) return null;
    await requirePlanEntitlement(context.userId, "postScheduler", "Scheduler access required.");
    const { data, error } = await supabaseAdmin
      .from("social_connections")
      .select("id,provider,provider_handle,provider_display_name")
      .eq("user_id", context.userId)
      .in("provider", ["facebook", "threads"])
      .eq("status", "active")
      .eq("reauth_required", false)
      .limit(SOCIAL_CONNECTION_LIST_LIMIT);
    if (error) throw new Error("Could not load publishing accounts.");
    return data;
  });
export const manageMetaPosts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ platform: platformSchema, connectionId: z.string().uuid(), op: operation })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    if (!canUseMetaDiscover(context.authUserId, context.userId))
      throw new Error("Management unavailable.");
    await requirePlanEntitlement(context.userId, "postScheduler", "Scheduler access required.");
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "connected-meta-management",
      context.userId,
    );
    const { data: row, error } = await supabaseAdmin
      .from("social_connections")
      .select("provider_user_id,access_token,facebook_user_access_token")
      .eq("id", data.connectionId)
      .eq("user_id", context.userId)
      .eq("provider", data.platform === "Threads" ? "threads" : "facebook")
      .eq("status", "active")
      .eq("reauth_required", false)
      .maybeSingle();
    const encrypted =
      data.platform === "Instagram" ? row?.facebook_user_access_token : row?.access_token;
    if (error || !row || !encrypted) throw new Error("Reconnect this account.");
    try {
      return await manageConnectedPosts(
        data.platform,
        row.provider_user_id,
        await decryptServerSecret(encrypted, "social"),
        data.op,
      );
    } catch {
      throw new Error(
        "Meta could not confirm this action. Check the original post and account permissions before retrying.",
      );
    }
  });
export const listThreadsTrends = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => market.parse(input))
  .handler(async ({ context, data }) => {
    if (!canUseMetaDiscover(context.authUserId, context.userId))
      throw new Error("Trends unavailable.");
    await requireContentWorkspace(context.userId, "discover");
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "connected-meta-trends",
      context.userId,
    );
    const { THREADS_APP_ID, THREADS_APP_SECRET } = process.env;
    if (!THREADS_APP_ID || !THREADS_APP_SECRET)
      throw new Error("Threads trends are not configured.");
    try {
      return await trendingTopics(
        data,
        "TH|" + THREADS_APP_ID.trim() + "|" + THREADS_APP_SECRET.trim(),
      );
    } catch (error) {
      throw new Error(
        error instanceof MetaResponseError
          ? error.message
          : "Could not reach Threads. Please try again later.",
      );
    }
  });

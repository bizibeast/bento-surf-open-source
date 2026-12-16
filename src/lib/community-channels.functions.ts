/* eslint-disable @typescript-eslint/no-explicit-any -- Additive channel migration is not present in generated Supabase types yet. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requirePlanEntitlement } from "./plan.server";
import { listCommunityChannels, requireCommunityChannel } from "./community-channels.server";
import type { CommunityChannel } from "./community-channels";
import { loadCommunityLikeSummaries } from "./community-likes.server";

const uuid = z.string().uuid();
const productInput = z.object({ productId: uuid });
const channelFields = {
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(500).default(""),
  postingMode: z.enum(["members", "creator"]),
};
async function ownedProduct(productId: string, creatorId: string) {
  const { data, error } = await supabaseAdmin
    .from("commerce_products")
    .select("id, creator_id")
    .eq("id", productId)
    .eq("creator_id", creatorId)
    .in("kind", ["paid_community", "membership"])
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Community not found.");
  return data;
}
async function requireChannelPlan(creatorId: string) {
  await requirePlanEntitlement(
    creatorId,
    "communities",
    "Community management is included with the Store plan.",
  );
}

export const getCreatorCommunityChannels = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) => productInput.parse(input))
  .handler(async ({ data, context }) => {
    await ownedProduct(data.productId, context.userId);
    return listCommunityChannels(supabaseAdmin, data.productId, context.userId, {
      includeArchived: true,
    });
  });

export const getCreatorCommunityFeed = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) => productInput.extend({ channelId: uuid }).parse(input))
  .handler(async ({ data, context }) => {
    await ownedProduct(data.productId, context.userId);
    await requireCommunityChannel(supabaseAdmin, {
      productId: data.productId,
      creatorId: context.userId,
      channelId: data.channelId,
      allowArchived: true,
    });
    const db = supabaseAdmin as any;
    const { data: posts, error } = await db
      .from("commerce_community_posts")
      .select(
        "id, channel_id, author_kind, author_name, body, is_pinned, resources, moderation_status, moderation_reason, created_at, updated_at",
      )
      .eq("creator_id", context.userId)
      .eq("product_id", data.productId)
      .eq("channel_id", data.channelId)
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    const ids = (posts ?? []).map((post: { id: string }) => post.id);
    const likeSummaries = await loadCommunityLikeSummaries(db, {
      productId: data.productId,
      creatorId: context.userId,
      postIds: ids,
      memberGrantId: null,
    });
    const { data: comments, error: commentError } = ids.length
      ? await db
          .from("commerce_community_comments")
          .select(
            "id, post_id, author_kind, author_name, body, moderation_status, moderation_reason, created_at, updated_at",
          )
          .eq("creator_id", context.userId)
          .eq("product_id", data.productId)
          .in("post_id", ids)
          .order("created_at", { ascending: true })
          .limit(1_000)
      : { data: [], error: null };
    if (commentError) throw new Error(commentError.message);
    return {
      posts: (posts ?? []).map((post: any) => ({ ...post, ...likeSummaries.get(post.id) })),
      comments: comments ?? [],
    };
  });

export const createCommunityChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => productInput.extend(channelFields).parse(input))
  .handler(async ({ data, context }): Promise<CommunityChannel> => {
    await requireChannelPlan(context.userId);
    await ownedProduct(data.productId, context.userId);
    // The database locks the product and enforces the twenty-channel limit atomically.
    const { data: channel, error } = await (supabaseAdmin as any)
      .from("commerce_community_channels")
      .insert({
        product_id: data.productId,
        creator_id: context.userId,
        name: data.name,
        description: data.description,
        posting_mode: data.postingMode,
      })
      .select("*")
      .single();
    if (error || !channel) throw new Error(error?.message || "Channel could not be created.");
    return channel;
  });

export const saveCommunityChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    productInput
      .extend({
        ...channelFields,
        channelId: uuid,
        archived: z.boolean(),
        expectedUpdatedAt: z.string().datetime({ offset: true }),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<CommunityChannel> => {
    await requireChannelPlan(context.userId);
    await ownedProduct(data.productId, context.userId);
    const channel = await requireCommunityChannel(supabaseAdmin, {
      productId: data.productId,
      creatorId: context.userId,
      channelId: data.channelId,
      allowArchived: true,
    });
    const changed = "This channel changed while you were editing. Refresh and try again.";
    if (new Date(channel.updated_at).getTime() !== new Date(data.expectedUpdatedAt).getTime())
      throw new Error(changed);
    const { data: updated, error } = await (supabaseAdmin as any)
      .from("commerce_community_channels")
      .update({
        name: data.name,
        description: data.description,
        posting_mode: data.postingMode,
        archived_at: data.archived ? channel.archived_at || new Date().toISOString() : null,
      })
      .eq("id", channel.id)
      .eq("product_id", data.productId)
      .eq("creator_id", context.userId)
      .eq("updated_at", channel.updated_at)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error(changed);
    return updated;
  });

/* eslint-disable @typescript-eslint/no-explicit-any -- Additive channel migration is not present in generated Supabase types yet. */
import { canMemberPostToChannel, type CommunityChannel } from "./community-channels";

export async function listCommunityChannels(
  db: any,
  productId: string,
  creatorId: string,
  { includeArchived = false }: { includeArchived?: boolean } = {},
): Promise<CommunityChannel[]> {
  let query = db
    .from("commerce_community_channels")
    .select("*")
    .eq("product_id", productId)
    .eq("creator_id", creatorId);
  if (!includeArchived) query = query.is("archived_at", null);
  const { data, error } = await query
    .order("position", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function requireCommunityChannel(
  db: any,
  input: {
    productId: string;
    creatorId: string;
    channelId?: string;
    allowArchived?: boolean;
  },
): Promise<CommunityChannel> {
  let query = db
    .from("commerce_community_channels")
    .select("*")
    .eq("product_id", input.productId)
    .eq("creator_id", input.creatorId);
  if (input.channelId) query = query.eq("id", input.channelId);
  else {
    if (!input.allowArchived) query = query.is("archived_at", null);
    query = query.order("position", { ascending: true }).order("id", { ascending: true }).limit(1);
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Channel not found.");
  if (data.archived_at && !input.allowArchived) throw new Error("This channel is archived.");
  return data;
}

export function assertCommunityChannelWritable(
  channel: CommunityChannel,
  {
    member = false,
    allowMemberPosts = true,
  }: { member?: boolean; allowMemberPosts?: boolean } = {},
) {
  if (channel.archived_at) throw new Error("This channel is archived.");
  if (member && !canMemberPostToChannel(channel, allowMemberPosts)) {
    throw new Error("Only the creator can publish in this channel.");
  }
}

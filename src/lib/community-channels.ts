export type CommunityChannel = {
  id: string;
  product_id: string;
  creator_id: string;
  name: string;
  description: string;
  position: number;
  posting_mode: "members" | "creator";
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export function canMemberPostToChannel(channel: CommunityChannel, allowMemberPosts = true) {
  return !channel.archived_at && channel.posting_mode === "members" && allowMemberPosts;
}

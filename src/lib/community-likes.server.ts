/* eslint-disable @typescript-eslint/no-explicit-any -- Like aggregates come from service-only RPCs ahead of generated database types. */
export type CommunityLikeSummary = { like_count: number; liked_by_member: boolean };

export function communityLikeSummary(value: any, member = true): CommunityLikeSummary {
  const count = Number(value?.like_count);
  return {
    like_count: Number.isSafeInteger(count) && count >= 0 ? count : 0,
    liked_by_member: member && value?.liked_by_member === true,
  };
}

export async function loadCommunityLikeSummaries(
  db: any,
  input: {
    productId: string;
    creatorId: string;
    postIds: string[];
    memberGrantId: string | null;
  },
): Promise<Map<string, CommunityLikeSummary>> {
  const ids = [...new Set(input.postIds)];
  // Member feeds have at most 100 posts and owner feeds at most 200.
  if (ids.length > 200) throw new Error("Too many community updates.");
  const summaries = new Map(ids.map((id) => [id, communityLikeSummary(null, false)]));
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    const { data, error } = await db.rpc("get_commerce_community_like_summaries", {
      p_product_id: input.productId,
      p_creator_id: input.creatorId,
      p_post_ids: batch,
      p_member_grant_id: input.memberGrantId,
    });
    if (error) throw new Error(error.message);
    const requested = new Set(batch);
    for (const row of data ?? []) {
      if (requested.has(row.post_id))
        summaries.set(row.post_id, communityLikeSummary(row, input.memberGrantId !== null));
    }
  }
  return summaries;
}

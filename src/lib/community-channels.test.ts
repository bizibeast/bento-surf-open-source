import { describe, expect, it } from "vitest";
import { canMemberPostToChannel, type CommunityChannel } from "./community-channels";
import {
  assertCommunityChannelWritable,
  requireCommunityChannel,
} from "./community-channels.server";
const channel = {
  id: "general",
  product_id: "p",
  creator_id: "c",
  name: "General",
  description: "",
  position: 0,
  posting_mode: "members",
  archived_at: null,
  created_at: "",
  updated_at: "",
} satisfies CommunityChannel;
describe("community channel boundaries", () => {
  it("restricts member publishing to active member channels within the product permission", () => {
    expect(canMemberPostToChannel(channel, true)).toBe(true);
    expect(canMemberPostToChannel(channel, false)).toBe(false);
    expect(canMemberPostToChannel({ ...channel, posting_mode: "creator" }, true)).toBe(false);
    expect(canMemberPostToChannel({ ...channel, archived_at: "2026-12-03" }, true)).toBe(false);
  });
  it("allows creator updates in announcement channels but denies every write to archived channels", () => {
    expect(() =>
      assertCommunityChannelWritable({ ...channel, posting_mode: "creator" }),
    ).not.toThrow();
    expect(() =>
      assertCommunityChannelWritable({ ...channel, posting_mode: "creator" }, { member: true }),
    ).toThrow(/creator/i);
    expect(() =>
      assertCommunityChannelWritable(channel, { member: true, allowMemberPosts: false }),
    ).toThrow(/creator/i);
    expect(() => assertCommunityChannelWritable({ ...channel, archived_at: "2026-12-03" })).toThrow(
      /archived/i,
    );
  });
  it("rejects a foreign channel rather than falling back to General", async () => {
    const filters: Record<string, unknown> = {};
    const q = {
      select: () => q,
      eq: (key: string, value: unknown) => {
        filters[key] = value;
        return q;
      },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({
        data: Object.entries(filters).every(([k, v]) => channel[k as keyof typeof channel] === v)
          ? channel
          : null,
        error: null,
      }),
    };
    const db = { from: () => q };
    await expect(
      requireCommunityChannel(db, { productId: "p", creatorId: "c", channelId: "other" }),
    ).rejects.toThrow(/not found/i);
    await expect(
      requireCommunityChannel(db, { productId: "wrong", creatorId: "c", channelId: "general" }),
    ).rejects.toThrow(/not found/i);
    await expect(
      requireCommunityChannel(db, { productId: "p", creatorId: "c", channelId: "general" }),
    ).resolves.toEqual(channel);
  });
  it("resolves the first active channel for a legacy request when General is archived", async () => {
    const rows = [
      { ...channel, archived_at: "2026-12-03" },
      { ...channel, id: "active", position: 1 },
    ];
    const filters: Array<(row: CommunityChannel) => boolean> = [];
    const q = {
      select: () => q,
      eq: (key: keyof CommunityChannel, value: unknown) => {
        filters.push((row) => row[key] === value);
        return q;
      },
      is: (key: keyof CommunityChannel, value: unknown) => {
        filters.push((row) => row[key] === value);
        return q;
      },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({
        data: rows.find((row) => filters.every((filter) => filter(row))) ?? null,
        error: null,
      }),
    };
    await expect(
      requireCommunityChannel({ from: () => q }, { productId: "p", creatorId: "c" }),
    ).resolves.toMatchObject({ id: "active" });
  });
});

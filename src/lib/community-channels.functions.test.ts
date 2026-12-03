import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  owner: "11111111-1111-4111-8111-111111111111",
  locked: false,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (v: unknown) => v;
    const b = {
      middleware: () => b,
      validator: (v: typeof validate) => {
        validate = v;
        return b;
      },
      handler: (fn: (v: unknown) => unknown) => (input: { data: unknown }) =>
        Promise.resolve().then(() =>
          fn({ data: validate(input.data), context: { userId: state.owner } }),
        ),
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./pages.functions", () => ({ invalidateCreatorPageCaches: vi.fn() }));
vi.mock("./email.server", () => ({ enqueueEmail: vi.fn(), enqueueEmailBatch: vi.fn() }));
vi.mock("./plan.server", () => ({
  getPlan: vi.fn(),
  requirePlanEntitlement: async () => {
    if (state.locked) throw new Error("Store required");
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      let patch: Record<string, unknown> | undefined;
      let inserted: Record<string, unknown> | undefined;
      let max = Infinity;
      const resolve = () => {
        let rows = (state.rows[table] || [])
          .filter((r) => filters.every((f) => f(r)))
          .slice(0, max);
        if (inserted) {
          const row = {
            ...inserted,
            id: channelId,
            archived_at: null,
            position: 1,
            updated_at: stamp,
          };
          state.rows[table].push(row);
          rows = [row];
        }
        if (patch) rows.forEach((r) => Object.assign(r, patch));
        return { data: rows, error: null };
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters.push((r) => r[k] === v);
          return q;
        },
        neq: (k: string, v: unknown) => {
          filters.push((r) => r[k] !== v);
          return q;
        },
        in: (k: string, v: unknown[]) => {
          filters.push((r) => v.includes(r[k]));
          return q;
        },
        is: (k: string, v: unknown) => {
          filters.push((r) => r[k] === v);
          return q;
        },
        order: () => q,
        range: () => q,
        or: () => q,
        limit: (n: number) => {
          max = n;
          return q;
        },
        update: (v: Record<string, unknown>) => {
          patch = v;
          return q;
        },
        insert: (v: Record<string, unknown>) => {
          inserted = v;
          return q;
        },
        maybeSingle: async () => {
          const result = resolve();
          return { ...result, data: result.data[0] || null };
        },
        single: async () => q.maybeSingle(),
        then: (fn: (v: unknown) => unknown) => Promise.resolve(resolve()).then(fn),
      };
      return q;
    },
  },
}));
import { createCreatorCommunityPost, createCreatorCommunityComment } from "./community.functions";
import {
  createCommunityChannel,
  getCreatorCommunityFeed,
  saveCommunityChannel,
} from "./community-channels.functions";
const productId = "22222222-2222-4222-8222-222222222222";
const channelId = "33333333-3333-4333-8333-333333333333";
const stamp = "2026-12-03T01:00:00Z";
beforeEach(() => {
  state.locked = false;
  state.rows = {
    profiles: [{ id: state.owner, username: "maya", display_name: "Maya" }],
    commerce_products: [{ id: productId, creator_id: state.owner, kind: "paid_community" }],
    commerce_community_channels: [
      {
        id: channelId,
        product_id: productId,
        creator_id: state.owner,
        name: "General",
        description: "",
        posting_mode: "members",
        archived_at: null,
        updated_at: stamp,
      },
    ],
    commerce_community_posts: [],
    commerce_community_comments: [],
  };
});
it("rejects foreign owner/product/channel combinations without writing", async () => {
  state.rows.commerce_community_channels[0].product_id = "other";
  await expect(
    saveCommunityChannel({
      data: {
        productId,
        channelId,
        name: "Stolen",
        description: "",
        postingMode: "members",
        archived: false,
        expectedUpdatedAt: stamp,
      },
    }),
  ).rejects.toThrow(/not found/i);
  expect(state.rows.commerce_community_channels[0].name).toBe("General");
  state.rows.commerce_products[0].creator_id = "other";
  await expect(
    createCommunityChannel({ data: { productId, name: "New", postingMode: "members" } }),
  ).rejects.toThrow(/not found/i);
});
it("rejects stale channel saves and missing plan before writing", async () => {
  await expect(
    saveCommunityChannel({
      data: {
        productId,
        channelId,
        name: "News",
        description: "",
        postingMode: "creator",
        archived: true,
        expectedUpdatedAt: "2026-12-02T01:00:00Z",
      },
    }),
  ).rejects.toThrow(/changed/i);
  state.locked = true;
  await expect(
    createCommunityChannel({ data: { productId, name: "New", postingMode: "members" } }),
  ).rejects.toThrow(/Store/);
});
it("validates names and saves per-channel archive/posting settings", async () => {
  await expect(
    createCommunityChannel({ data: { productId, name: " ", postingMode: "members" } }),
  ).rejects.toThrow();
  await saveCommunityChannel({
    data: {
      productId,
      channelId,
      name: "News",
      description: "Updates",
      postingMode: "creator",
      archived: true,
      expectedUpdatedAt: stamp,
    },
  });
  expect(state.rows.commerce_community_channels[0]).toMatchObject({
    name: "News",
    posting_mode: "creator",
    archived_at: expect.any(String),
  });
});
it("filters selected channel before feed limit and does not return other-channel comments", async () => {
  state.rows.commerce_community_posts = Array.from({ length: 220 }, (_, i) => ({
    id: `other-${i}`,
    product_id: productId,
    creator_id: state.owner,
    channel_id: "other",
  })).concat([
    { id: "selected", product_id: productId, creator_id: state.owner, channel_id: channelId },
  ]);
  state.rows.commerce_community_comments = [
    { id: "private", post_id: "other-0", product_id: productId, creator_id: state.owner },
    { id: "reply", post_id: "selected", product_id: productId, creator_id: state.owner },
  ];
  const result = await getCreatorCommunityFeed({ data: { productId, channelId } });
  expect(result.posts.map((row: { id: string }) => row.id)).toEqual(["selected"]);
  expect(result.comments.map((row: { id: string }) => row.id)).toEqual(["reply"]);
});

it("creator publishing rejects archived and foreign channels before content writes", async () => {
  state.rows.commerce_community_channels[0].archived_at = stamp;
  await expect(
    createCreatorCommunityPost({ data: { productId, channelId, body: "No post" } }),
  ).rejects.toThrow(/archived/i);
  expect(state.rows.commerce_community_posts).toHaveLength(0);
  state.rows.commerce_community_channels[0].archived_at = null;
  state.rows.commerce_community_channels[0].product_id = "other";
  await expect(
    createCreatorCommunityPost({ data: { productId, channelId, body: "No post" } }),
  ).rejects.toThrow(/not found/i);
  expect(state.rows.commerce_community_posts).toHaveLength(0);
});
it("creator replies inherit the post channel and reject archived channels", async () => {
  state.rows.commerce_community_channels[0].archived_at = stamp;
  state.rows.commerce_community_posts = [
    {
      id: channelId,
      product_id: productId,
      creator_id: state.owner,
      channel_id: channelId,
      moderation_status: "published",
    },
  ];
  await expect(
    createCreatorCommunityComment({ data: { productId, postId: channelId, body: "No reply" } }),
  ).rejects.toThrow(/archived/i);
  expect(state.rows.commerce_community_comments).toHaveLength(0);
});

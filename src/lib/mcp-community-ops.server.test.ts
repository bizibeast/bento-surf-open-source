/* eslint-disable @typescript-eslint/no-explicit-any -- Stateful Supabase doubles exercise tenant filters, limits and compare-and-swap writes. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  communityMutationInputSchema,
  communityWorkspaceInputSchema,
} from "./mcp-community-contract";
const state = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  calls: [] as any[],
  rpc: vi.fn(),
  notify: vi.fn(),
  invite: vi.fn(),
  locked: false,
  fail: "",
  race: "",
  failAction: "",
}));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
vi.mock("./plan.server", () => ({
  getPlan: vi.fn().mockResolvedValue("store"),
  requirePlanEntitlement: async () => {
    if (state.locked) throw new Error("Store required");
  },
}));
vi.mock("./community.functions", () => ({
  creatorCommunityProduct: async (creatorId: string, productId: string) => {
    const row = state.rows.commerce_products.find(
      (r) =>
        r.id === productId &&
        r.creator_id === creatorId &&
        ["paid_community", "membership"].includes(r.kind),
    );
    if (!row) throw new Error("Community not found.");
    return { ...row };
  },
  creatorCommunityIdentity: async () => ({ name: "Creator", username: "creator" }),
  notifyCommunityMembers: state.notify,
  queueCommunityInvite: state.invite,
  communityTokenHash: async () => "hash",
  randomCommunityAccessToken: () => "token",
}));
vi.mock("./pages.functions", async (original) => ({
  ...(await original<any>()),
  invalidateCreatorPageCaches: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: state.rpc,
    from: (table: string) => {
      const call: any = { table, filters: [], action: "select", max: Infinity, orders: [] };
      state.calls.push(call);
      const resolve = () => {
        if (state.fail === table && (!state.failAction || state.failAction === call.action))
          return { data: null, error: { message: "Database failed" }, count: null };
        let rows = (state.rows[table] ?? []).filter((r) => call.filters.every((f: any) => f(r)));
        const count = rows.length;
        for (const [key, ascending] of [...call.orders].reverse())
          rows = [...rows].sort(
            (a, b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * (ascending ? 1 : -1),
          );
        rows = rows.slice(0, call.max);
        if (call.action === "insert") {
          if (table === "commerce_community_channels" && state.rows[table].length >= 20)
            return { data: null, error: { message: "Channel limit reached" } };
          rows = [{ id: channelId, ...call.value }];
          state.rows[table].push(rows[0]);
        }
        if (call.action === "update") {
          if (state.race === table) rows = [];
          rows.forEach((r) => Object.assign(r, call.value));
        }
        if (call.action === "delete")
          state.rows[table] = state.rows[table].filter((r) => !rows.includes(r));
        const projected =
          call.columns && call.columns !== "*"
            ? rows.map((r) =>
                Object.fromEntries(
                  call.columns.split(",").map((k: string) => [k.trim(), r[k.trim()]]),
                ),
              )
            : rows.map((r) => ({ ...r }));
        return {
          data: call.head ? null : call.single ? (projected[0] ?? null) : projected,
          count,
          error: null,
        };
      };
      const q: any = {
        select: (columns: string, options?: any) => {
          call.columns = columns;
          call.head = options?.head;
          return q;
        },
        eq: (k: string, v: any) => {
          call.filters.push((r: any) => r[k] === v);
          return q;
        },
        neq: (k: string, v: any) => {
          call.filters.push((r: any) => r[k] !== v);
          return q;
        },
        in: (k: string, v: any[]) => {
          call.filters.push((r: any) => v.includes(r[k]));
          return q;
        },
        is: (k: string, v: any) => {
          call.filters.push((r: any) => r[k] === v);
          return q;
        },
        order: (k: string, options: any) => {
          call.orders.push([k, options?.ascending !== false]);
          return q;
        },
        limit: (n: number) => {
          call.max = n;
          return q;
        },
        update: (value: any) => {
          call.action = "update";
          call.value = value;
          return q;
        },
        insert: (value: any) => {
          call.action = "insert";
          call.value = value;
          return q;
        },
        delete: () => {
          call.action = "delete";
          return q;
        },
        maybeSingle: async () => {
          call.single = true;
          return resolve();
        },
        single: async () => {
          call.single = true;
          return resolve();
        },
        then: (fn: any) => Promise.resolve(resolve()).then(fn),
      };
      return q;
    },
  },
}));
import {
  getCommunityWorkspace,
  mutateCommunity,
  type CreatorMcpContext,
} from "./mcp.creator-ops.server";
const owner = "11111111-1111-4111-8111-111111111111";
const productId = "22222222-2222-4222-8222-222222222222";
const channelId = "33333333-3333-4333-8333-333333333333";
const otherId = "44444444-4444-4444-8444-444444444444";
const stamp = "2026-12-03T01:00:00Z";
const ctx = { userId: owner, supabase: {} } as CreatorMcpContext;
const post = (id: string, channel = channelId) => ({
  id,
  channel_id: channel,
  product_id: productId,
  creator_id: owner,
  created_at: stamp,
  moderation_status: "published",
});
beforeEach(() => {
  state.calls = [];
  state.locked = false;
  state.fail = "";
  state.failAction = "";
  state.race = "";
  state.notify.mockReset().mockResolvedValue({ notified: 0, emailsQueued: 0 });
  state.invite.mockReset();
  state.rpc.mockReset().mockImplementation(async (_: string, p: any) => ({
    data: p.p_post_ids.map((post_id: string) => ({
      post_id,
      like_count: "2007",
      liked_by_member: true,
      actors: ["secret"],
    })),
    error: null,
  }));
  state.rows = {
    commerce_products: [
      {
        id: productId,
        creator_id: owner,
        kind: "paid_community",
        status: "published",
        updated_at: stamp,
        settings: {
          rules: "Old",
          communityAvatarUrl: "https://example.com/avatar.png",
          unrelated: true,
        },
      },
    ],
    commerce_community_channels: [
      {
        id: channelId,
        product_id: productId,
        creator_id: owner,
        name: "General",
        posting_mode: "members",
        archived_at: null,
        updated_at: stamp,
        position: 0,
      },
    ],
    commerce_access_grants: [],
    commerce_community_posts: [],
    commerce_community_comments: [],
  };
});
describe("remote creator community workspace", () => {
  it("rejects an explicit foreign community instead of falling back", async () => {
    await expect(getCommunityWorkspace(ctx, otherId)).rejects.toThrow(/not found/i);
    expect(state.calls.filter((c) => c.table === "commerce_access_grants")).toHaveLength(0);
  });
  it("filters channel and parent posts before feed limits and allows owner archived reads", async () => {
    state.rows.commerce_community_channels[0].archived_at = stamp;
    state.rows.commerce_community_posts = [
      ...Array.from({ length: 230 }, (_, i) => post(`other-${i}`, otherId)),
      post("selected"),
    ];
    state.rows.commerce_community_comments = [
      { id: "foreign", post_id: "other-0", creator_id: owner, product_id: productId },
      { id: "reply", post_id: "selected", creator_id: owner, product_id: productId },
    ];
    const result = await getCommunityWorkspace(ctx, productId, channelId);
    expect(result.selectedChannelId).toBe(channelId);
    expect(result.channels).toHaveLength(1);
    expect(result.posts.map((p: any) => p.id)).toEqual(["selected"]);
    expect(result.comments.map((c: any) => c.id)).toEqual(["reply"]);
    expect(result.posts[0]).toMatchObject({ like_count: 2007 });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("returns an empty feed when no active channel exists and rejects a foreign channel", async () => {
    state.rows.commerce_community_channels[0].archived_at = stamp;
    expect((await getCommunityWorkspace(ctx, productId)).posts).toEqual([]);
    expect((await getCommunityWorkspace(ctx, productId)).selectedChannelId).toBeNull();
    await expect(getCommunityWorkspace(ctx, productId, otherId)).rejects.toThrow(
      /channel.*not found/i,
    );
  });
  it("bounds safe member rows while returning exact counts beyond 1000 and two aggregate batches", async () => {
    state.rows.commerce_access_grants = Array.from({ length: 1207 }, (_, i) => ({
      id: `grant-${i}`,
      product_id: productId,
      creator_id: owner,
      buyer_email: `member${i}@example.com`,
      status: "active",
      source: "manual",
      token_hash: "TOKEN_SECRET",
      member_avatar_upload_key: "UPLOAD_SECRET",
      member_avatar_upload_url: "URL_SECRET",
      snapshot: "SNAPSHOT_SECRET",
    }));
    state.rows.commerce_community_posts = Array.from({ length: 250 }, (_, i) => post(`post-${i}`));
    const result = await getCommunityWorkspace(ctx, productId);
    expect(result.members.length).toBeLessThanOrEqual(200);
    expect(result.stats.activeMembers).toBe(1207);
    expect(result.posts).toHaveLength(200);
    expect(state.rpc).toHaveBeenCalledTimes(2);
    for (const [, input] of state.rpc.mock.calls)
      expect(input).toMatchObject({
        p_creator_id: owner,
        p_product_id: productId,
        p_member_grant_id: null,
        p_post_ids: expect.any(Array),
      });
    for (const [, input] of state.rpc.mock.calls) expect(input.p_post_ids).toHaveLength(100);
    expect(JSON.stringify(result)).not.toMatch(
      /TOKEN_SECRET|UPLOAD_SECRET|URL_SECRET|SNAPSHOT_SECRET|actors|liked_by_member/,
    );
    expect(result.posts.every((p: any) => p.like_count === 2007)).toBe(true);
  });
});
describe("remote creator community mutations", () => {
  it("requires an owned active channel before publishing or notifying", async () => {
    state.rows.commerce_community_channels[0].archived_at = stamp;
    await expect(
      mutateCommunity(ctx, { action: "create_post", productId, channelId, body: "Update" }),
    ).rejects.toThrow(/archived/i);
    state.rows.commerce_community_channels[0].archived_at = null;
    state.rows.commerce_community_channels[0].creator_id = "foreign";
    await expect(
      mutateCommunity(ctx, { action: "create_post", productId, channelId, body: "Update" }),
    ).rejects.toThrow(/not found/i);
    expect(state.rows.commerce_community_posts).toHaveLength(0);
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("publishes as creator using the default channel and scopes notifications", async () => {
    state.rows.commerce_community_channels[0].posting_mode = "creator";
    state.rows.commerce_products[0].settings.allowMemberPosts = false;
    const result = await mutateCommunity(ctx, {
      action: "create_post",
      productId,
      body: "Update",
      accessGrantId: otherId,
    });
    expect(result).toMatchObject({
      channel_id: channelId,
      author_kind: "creator",
      access_grant_id: null,
    });
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ channelId }));
  });
  it("denies replies to archived channel posts and writes creator replies to active posts", async () => {
    state.rows.commerce_community_posts = [post(otherId)];
    state.rows.commerce_community_channels[0].archived_at = stamp;
    await expect(
      mutateCommunity(ctx, { action: "create_comment", productId, postId: otherId, body: "Reply" }),
    ).rejects.toThrow(/archived/i);
    expect(state.rows.commerce_community_comments).toHaveLength(0);
    state.rows.commerce_community_channels[0].archived_at = null;
    await expect(
      mutateCommunity(ctx, { action: "create_comment", productId, postId: otherId, body: "Reply" }),
    ).resolves.toMatchObject({ author_kind: "creator", access_grant_id: null });
  });
  it("checks plan, foreign channel scope, stale version and database channel cap", async () => {
    const input = {
      action: "save_channel",
      productId,
      channelId,
      name: "News",
      description: "",
      postingMode: "creator",
      archived: true,
      expectedUpdatedAt: stamp,
    };
    state.locked = true;
    await expect(mutateCommunity(ctx, input)).rejects.toThrow(/Store/);
    state.locked = false;
    await expect(
      mutateCommunity(ctx, { ...input, expectedUpdatedAt: "2026-12-02T01:00:00Z" }),
    ).rejects.toThrow(/changed/i);
    state.rows.commerce_community_channels[0].product_id = otherId;
    await expect(mutateCommunity(ctx, input)).rejects.toThrow(/not found/i);
    state.rows.commerce_community_channels = Array.from({ length: 20 }, () => ({
      product_id: productId,
    }));
    await expect(
      mutateCommunity(ctx, {
        action: "create_channel",
        productId,
        name: "New",
        postingMode: "members",
      }),
    ).rejects.toThrow(/limit/i);
  });
  it("saves channel flags and detects a simultaneous channel edit", async () => {
    const input = {
      action: "save_channel",
      productId,
      channelId,
      name: "News",
      postingMode: "creator",
      archived: true,
      expectedUpdatedAt: stamp,
    };
    await expect(mutateCommunity(ctx, input)).resolves.toMatchObject({
      name: "News",
      posting_mode: "creator",
      archived_at: expect.any(String),
    });
    state.race = "commerce_community_channels";
    await expect(mutateCommunity(ctx, input)).rejects.toThrow(/changed/i);
  });
  it("preserves other settings during branding/settings saves and rejects stale/CAS conflicts", async () => {
    const branding = {
      action: "update_branding",
      productId,
      communityAvatarUrl: null,
      communityCoverUrl: "https://example.com/cover.png",
      expectedUpdatedAt: stamp,
    };
    await expect(mutateCommunity(ctx, branding)).resolves.toMatchObject({
      cover_url: branding.communityCoverUrl,
      settings: { communityAvatarUrl: null, unrelated: true, rules: "Old" },
    });
    await expect(
      mutateCommunity(ctx, { ...branding, expectedUpdatedAt: "2026-12-02T01:00:00Z" }),
    ).rejects.toThrow(/changed/i);
    const settings = {
      action: "update_settings",
      productId,
      welcomeMessage: "Welcome",
      rules: "New",
      allowMemberPosts: false,
    };
    await expect(mutateCommunity(ctx, settings)).resolves.toMatchObject({
      settings: { unrelated: true, communityAvatarUrl: null, rules: "New" },
    });
    state.race = "commerce_products";
    await expect(mutateCommunity(ctx, settings)).rejects.toThrow(/changed/i);
    await expect(
      mutateCommunity(ctx, { ...branding, communityAvatarUrl: "http://localhost/private" }),
    ).rejects.toThrow();
  });
  it.each(["active", "revoked"])(
    "propagates a %s status write failure before sending invitations",
    async (status) => {
      state.rows.commerce_access_grants = [
        {
          id: otherId,
          product_id: productId,
          creator_id: owner,
          buyer_email: "member@example.com",
          status: "revoked",
        },
      ];
      state.fail = "commerce_access_grants";
      state.failAction = "update";
      await expect(
        mutateCommunity(ctx, { action: "set_member_status", grantId: otherId, status }),
      ).rejects.toThrow(/could not be updated/i);
      expect(state.invite).not.toHaveBeenCalled();
      expect(state.rows.commerce_access_grants[0].status).toBe("revoked");
    },
  );
  it("rejects noncommunity and foreign member grants before changing their roles", async () => {
    state.rows.commerce_access_grants = [
      { id: otherId, product_id: channelId, creator_id: owner, community_role: "member" },
    ];
    await expect(
      mutateCommunity(ctx, {
        action: "update_member",
        grantId: otherId,
        role: "moderator",
        notificationsEnabled: true,
      }),
    ).rejects.toThrow(/not found/i);
    state.rows.commerce_access_grants[0].product_id = productId;
    state.rows.commerce_access_grants[0].creator_id = "foreign";
    await expect(
      mutateCommunity(ctx, {
        action: "update_member",
        grantId: otherId,
        role: "moderator",
        notificationsEnabled: true,
      }),
    ).rejects.toThrow(/not found/i);
    expect(state.rows.commerce_access_grants[0].community_role).toBe("member");
  });
  it.each([
    "http://localhost/private",
    "https://10.0.0.1/private",
    "https://user:password@example.com/private",
  ])("rejects nonpublic resource URL %s before publishing", async (url) => {
    await expect(
      mutateCommunity(ctx, {
        action: "create_post",
        productId,
        body: "Update",
        resources: [{ label: "Resource", url }],
      }),
    ).rejects.toThrow();
    expect(state.rows.commerce_community_posts).toHaveLength(0);
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("prevents foreign pin/moderation writes and surfaces member status database failures", async () => {
    state.rows.commerce_community_posts = [
      { ...post(otherId), creator_id: "foreign", is_pinned: false },
    ];
    await expect(
      mutateCommunity(ctx, { action: "pin_post", productId, postId: otherId, pinned: true }),
    ).rejects.toThrow(/not found/i);
    await expect(
      mutateCommunity(ctx, {
        action: "moderate",
        productId,
        contentId: otherId,
        kind: "post",
        status: "removed",
      }),
    ).rejects.toThrow(/not found/i);
    expect(state.rows.commerce_community_posts[0].is_pinned).toBe(false);
    state.fail = "commerce_access_grants";
    await expect(
      mutateCommunity(ctx, { action: "set_member_status", grantId: otherId, status: "revoked" }),
    ).rejects.toThrow();
    expect(state.invite).not.toHaveBeenCalled();
  });
});

it("exposes discoverable shared community schemas without member impersonation actions", () => {
  const json = z.toJSONSchema(communityMutationInputSchema);
  expect(JSON.stringify(json)).toContain("save_channel");
  expect(JSON.stringify(json)).toContain("communityCoverUrl");
  expect(z.toJSONSchema(communityWorkspaceInputSchema).properties).toHaveProperty("channelId");
  expect(
    communityMutationInputSchema.safeParse({
      action: "save_channel",
      productId,
      channelId,
      name: "News",
      postingMode: "creator",
      archived: true,
    }).success,
  ).toBe(false);
  for (const action of ["like_post", "verify_member", "request_otp"]) {
    expect(communityMutationInputSchema.safeParse({ action, productId }).success).toBe(false);
  }
});

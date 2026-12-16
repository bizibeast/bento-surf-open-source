import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ownerId: "11111111-1111-4111-8111-111111111111",
  locked: false,
  conflict: false,
  beforeWrite: null as null | (() => void),
  product: {} as Record<string, unknown>,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (input: unknown) => input;
    const builder = {
      middleware: () => builder,
      validator: (fn: typeof validate) => {
        validate = fn;
        return builder;
      },
      handler: (fn: (input: unknown) => unknown) => (input: { data: unknown }) =>
        Promise.resolve().then(() =>
          fn({ data: validate(input.data), context: { userId: state.ownerId } }),
        ),
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./plan.server", () => ({
  getPlan: vi.fn(),
  requirePlanEntitlement: async () => {
    if (state.locked) throw new Error("Store required");
  },
}));
vi.mock("./email.server", () => ({ enqueueEmail: vi.fn(), enqueueEmailBatch: vi.fn() }));
vi.mock("./pages.functions", () => ({ invalidateCreatorPageCaches: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      let patch: Record<string, unknown> | null = null;
      const filters: Array<[string, unknown]> = [];
      let kinds: string[] | null = null;
      const query = {
        select: () => query,
        update: (value: Record<string, unknown>) => {
          patch = value;
          state.beforeWrite?.();
          return query;
        },
        eq: (field: string, value: unknown) => {
          filters.push([field, value]);
          return query;
        },
        in: (_field: string, values: string[]) => {
          kinds = values;
          return query;
        },
        single: async () => query.maybeSingle(),
        maybeSingle: async () => {
          const matches =
            filters.every(([field, value]) => state.product[field] === value) &&
            (!kinds || kinds.includes(String(state.product.kind)));
          if (!matches || (patch && state.conflict)) return { data: null, error: null };
          if (patch) state.product = { ...state.product, ...patch };
          return { data: { ...state.product }, error: null };
        },
      };
      return query;
    },
  },
}));

import { saveCommunityBranding, saveCommunitySettings } from "./community.functions";
import { invalidateCreatorPageCaches } from "./pages.functions";
const productId = "22222222-2222-4222-8222-222222222222";
const updatedAt = "2026-11-29T10:00:00+00:00";
const input = () => ({
  data: {
    productId,
    communityAvatarUrl: "https://cdn.example.com/a.jpg",
    coverUrl: "https://cdn.example.com/c.jpg",
    expectedUpdatedAt: updatedAt,
  },
});

beforeEach(() => {
  vi.mocked(invalidateCreatorPageCaches).mockClear();
  state.locked = false;
  state.conflict = false;
  state.beforeWrite = null;
  state.product = {
    id: productId,
    creator_id: state.ownerId,
    kind: "paid_community",
    updated_at: updatedAt,
    cover_url: null,
    settings: {
      welcomeMessage: "",
      rules: "Be kind",
      allowMemberPosts: false,
      website: { brand: "Keep me" },
    },
  };
});

describe("community appearance save", () => {
  it("saves appearance independently of welcome content and preserves other settings", async () => {
    await saveCommunityBranding(input());
    expect(invalidateCreatorPageCaches).toHaveBeenCalledWith(expect.anything(), state.ownerId);
    expect(state.product).toMatchObject({
      cover_url: "https://cdn.example.com/c.jpg",
      settings: {
        communityAvatarUrl: "https://cdn.example.com/a.jpg",
        welcomeMessage: "",
        rules: "Be kind",
        allowMemberPosts: false,
        website: { brand: "Keep me" },
      },
    });
  });
  it("clears both images for memberships", async () => {
    state.product.kind = "membership";
    await saveCommunityBranding({
      data: { ...input().data, communityAvatarUrl: "", coverUrl: null },
    });
    expect(state.product.cover_url).toBeNull();
    expect(state.product.settings).toMatchObject({ communityAvatarUrl: null, rules: "Be kind" });
  });
  it.each(["foreign", "wrong-kind", "locked", "stale", "concurrent"])(
    "rejects %s writes without changing appearance",
    async (scenario) => {
      if (scenario === "foreign") state.product.creator_id = "33333333-3333-4333-8333-333333333333";
      if (scenario === "wrong-kind") state.product.kind = "course";
      if (scenario === "locked") state.locked = true;
      if (scenario === "stale") state.product.updated_at = "2026-11-29T11:00:00+00:00";
      if (scenario === "concurrent") state.conflict = true;
      await expect(saveCommunityBranding(input())).rejects.toThrow();
      expect(state.product.cover_url).toBeNull();
      expect(state.product.settings).not.toHaveProperty("communityAvatarUrl");
      expect(invalidateCreatorPageCaches).not.toHaveBeenCalled();
    },
  );
  it("rejects unsafe images before saving", async () => {
    await expect(
      saveCommunityBranding({
        data: { ...input().data, communityAvatarUrl: "https://127.0.0.1/x" },
      }),
    ).rejects.toThrow();
    expect(state.product.cover_url).toBeNull();
  });
});

// A different settings card can save after the initial read but before the UPDATE.
it("keeps newly saved images when a member-experience write loses a race", async () => {
  state.beforeWrite = () => {
    state.beforeWrite = null;
    state.product = {
      ...state.product,
      updated_at: "2026-11-29T11:00:00Z",
      cover_url: "https://cdn.example.com/new-cover.jpg",
      settings: {
        ...(state.product.settings as object),
        communityAvatarUrl: "https://cdn.example.com/new-avatar.jpg",
      },
    };
  };
  await expect(
    saveCommunitySettings({
      data: {
        productId,
        welcomeMessage: "New welcome",
        rules: "Updated rules",
        allowMemberPosts: true,
      },
    }),
  ).rejects.toThrow(/changed/i);
  expect(state.product.cover_url).toBe("https://cdn.example.com/new-cover.jpg");
  expect(state.product.settings).toMatchObject({
    communityAvatarUrl: "https://cdn.example.com/new-avatar.jpg",
    welcomeMessage: "",
  });
});

it("rejects a stale appearance version even within the same millisecond", async () => {
  state.product.updated_at = "2026-11-29T10:00:00.000456Z";
  await expect(
    saveCommunityBranding({
      data: { ...input().data, expectedUpdatedAt: "2026-11-29T10:00:00.000123Z" },
    }),
  ).rejects.toThrow(/changed/i);
  expect(state.product.cover_url).toBeNull();
});

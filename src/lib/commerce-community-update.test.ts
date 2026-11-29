import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  owner: "11111111-1111-4111-8111-111111111111",
  product: {} as Record<string, unknown>,
  reads: 0,
  writes: 0,
  beforeWrite: null as null | (() => void),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    let validate = (input: unknown) => input;
    const fn = {
      middleware: () => fn,
      validator: (next: typeof validate) => {
        validate = next;
        return fn;
      },
      handler: (handler: (input: unknown) => unknown) => async (input: { data: unknown }) =>
        handler({
          data: validate(input.data),
          context: { userId: state.owner, supabase: { from } },
        }),
    };
    return fn;
  },
}));
function from() {
  state.reads += 1;
  const filters: Array<[string, unknown]> = [];
  let patch: Record<string, unknown> | undefined;
  const finish = async () => {
    if (!filters.every(([key, value]) => state.product[key] === value))
      return { data: null, error: null };
    if (patch) {
      state.product = { ...state.product, ...patch };
      state.writes += 1;
    }
    return { data: { ...state.product }, error: null };
  };
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      filters.push([key, value]);
      return query;
    },
    update: (value: Record<string, unknown>) => {
      patch = value;
      state.beforeWrite?.();
      return query;
    },
    single: finish,
    maybeSingle: finish,
  };
  return query;
}
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from } }));
vi.mock("./plan.server", () => ({
  getPlan: vi.fn().mockResolvedValue("store"),
  requirePlanEntitlement: vi.fn(),
}));
import { updateCommerceProduct } from "./commerce.functions";

const id = "22222222-2222-4222-8222-222222222222";
const version = "2026-11-29T10:00:00.000123Z";
const input = (kind: "paid_community" | "membership" | "course" = "paid_community") => ({
  kind,
  title: "Changed title",
  subtitle: "",
  description: "A community.",
  pricing_type: "subscription",
  price_amount: 1900,
  currency: "usd",
  billing_interval: "month",
  cta_label: "Join",
  cover_url: "https://cdn.example.com/old-cover.jpg",
  settings: {
    welcomeMessage: "Keep this private",
    benefits: ["Conversation"],
    communityAvatarUrl: "https://cdn.example.com/old-avatar.jpg",
  },
});
beforeEach(() => {
  state.reads = 0;
  state.writes = 0;
  state.beforeWrite = null;
  state.product = {
    id,
    creator_id: state.owner,
    status: "draft",
    updated_at: version,
    ...input(),
    title: "Original title",
    noindex: true,
  };
});

it.each(["paid_community", "membership"] as const)(
  "rejects a stale %s editor before overwriting newer images",
  async (kind) => {
    state.product = {
      ...state.product,
      kind,
      updated_at: "2026-11-29T11:00:00Z",
      cover_url: "https://cdn.example.com/new-cover.jpg",
      settings: { communityAvatarUrl: "https://cdn.example.com/new-avatar.jpg" },
    };
    await expect(
      updateCommerceProduct({
        data: { id, product: input(kind), expectedUpdatedAt: version },
      } as never),
    ).rejects.toThrow(/changed/i);
    expect(state.writes).toBe(0);
    expect(state.product.cover_url).toBe("https://cdn.example.com/new-cover.jpg");
  },
);

it("requires an opening version for a full community draft", async () => {
  await expect(updateCommerceProduct({ data: { id, product: input() } } as never)).rejects.toThrow(
    /reopen|version/i,
  );
  expect(state.reads).toBe(0);
});

it("rejects an interleaving appearance save after loading the community", async () => {
  state.beforeWrite = () => {
    state.beforeWrite = null;
    state.product = {
      ...state.product,
      updated_at: "2026-11-29T11:00:00Z",
      cover_url: "https://cdn.example.com/new-cover.jpg",
      settings: { communityAvatarUrl: "https://cdn.example.com/new-avatar.jpg" },
    };
  };
  await expect(
    updateCommerceProduct({ data: { id, product: input(), expectedUpdatedAt: version } } as never),
  ).rejects.toThrow(/changed/i);
  expect(state.writes).toBe(0);
  expect(state.product.cover_url).toBe("https://cdn.example.com/new-cover.jpg");
});

it("does not collapse distinct PostgreSQL versions within one millisecond", async () => {
  state.product.updated_at = "2026-11-29T10:00:00.000456Z";
  await expect(
    updateCommerceProduct({ data: { id, product: input(), expectedUpdatedAt: version } } as never),
  ).rejects.toThrow(/changed/i);
  expect(state.writes).toBe(0);
});

it("saves the current community draft and leaves unrelated product updates compatible", async () => {
  await updateCommerceProduct({
    data: { id, product: input(), expectedUpdatedAt: version },
  } as never);
  expect(state.writes).toBe(1);
  state.product = { ...state.product, kind: "course" };
  await updateCommerceProduct({ data: { id, product: input("course") } } as never);
  expect(state.writes).toBe(2);
});

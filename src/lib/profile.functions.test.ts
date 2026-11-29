/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles model Supabase query chains and server function context. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sync: vi.fn(),
  single: vi.fn(),
  getPlan: vi.fn(),
  eq: vi.fn(),
  enforceRateLimit: vi.fn(),
  adminFrom: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHost: () => "localhost:8080" }));
vi.mock("@/lib/request-security.server", () => ({
  enforceRequestRateLimit: mocks.enforceRateLimit,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.adminFrom },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: any) => fn,
  createServerFn: () => {
    let validate = (data: any) => data;
    const query: any = {
      update: () => query,
      eq: (...args: unknown[]) => {
        mocks.eq(...args);
        return query;
      },
      select: () => query,
      single: mocks.single,
    };
    const fn: any = {
      middleware: () => fn,
      validator: (value: any) => {
        validate = value;
        return fn;
      },
      handler: (handler: any) => (input: any) =>
        handler({
          data: validate(input?.data),
          context: {
            userId: "owner",
            authUserId: "login-owner",
            supabase: { from: () => query },
          },
        }),
    };
    return fn;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./pages.functions", () => ({ setSystemPageVisibility: mocks.sync }));
vi.mock("./plan.server", () => ({ getPlan: mocks.getPlan }));
import {
  profileUpdateSchema,
  sanitizePublicProfileBlocks,
  updateProfile,
  getPublicProfileForRequest,
} from "./profile.functions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.single.mockResolvedValue({ data: { id: "owner" }, error: null });
  mocks.getPlan.mockResolvedValue("creator");
});

it.each([true, false])("syncs store page visibility %s", async (enabled) => {
  await updateProfile({ data: { store_page_enabled: enabled } });
  expect(mocks.sync).toHaveBeenCalledWith(
    expect.anything(),
    "owner",
    "store",
    enabled,
    undefined,
    "manual",
  );
});

it("leaves the store page alone for unrelated profile changes", async () => {
  await updateProfile({ data: { bio: "Hello" } });
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("updates the selected workspace rather than the login identity", async () => {
  await updateProfile({ data: { bio: "Workspace A" } });

  expect(mocks.eq).toHaveBeenCalledWith("id", "owner");
  expect(mocks.eq).not.toHaveBeenCalledWith("id", "login-owner");
});

it("retains the store plan gate", async () => {
  mocks.getPlan.mockResolvedValue("free");
  await expect(updateProfile({ data: { store_page_enabled: true } })).rejects.toThrow("Upgrade");
  expect(mocks.sync).not.toHaveBeenCalled();
});

it("serves the Bento homepage without a profile cache, rate limit, or database lookup", async () => {
  expect(await getPublicProfileForRequest({ data: { segments: [] } })).toBeNull();
  expect(mocks.enforceRateLimit).not.toHaveBeenCalled();
  expect(mocks.adminFrom).not.toHaveBeenCalled();
});

describe("profileUpdateSchema", () => {
  it("preserves a creator's search-engine visibility preference", () => {
    expect(profileUpdateSchema.parse({ noindex: true })).toEqual({ noindex: true });
    expect(profileUpdateSchema.parse({ noindex: false })).toEqual({ noindex: false });
  });
});

describe("public profile block serialization", () => {
  it("strips newsletter linkage without mutating stored block content", () => {
    const stored = [
      {
        id: "capture",
        type: "email_capture",
        content: {
          title: "Join Studio Notes",
          newsletterPublicationId: "11111111-1111-4111-8111-111111111111",
        },
      },
    ];
    expect(sanitizePublicProfileBlocks(stored as never)).toEqual([
      { id: "capture", type: "email_capture", content: { title: "Join Studio Notes" } },
    ]);
    expect(stored[0].content.newsletterPublicationId).toBe("11111111-1111-4111-8111-111111111111");
  });
});

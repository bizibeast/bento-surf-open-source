/* eslint-disable @typescript-eslint/no-explicit-any -- In-memory service-role query boundary. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, any>>>,
  failRegistration: false,
  denyRegistration: false,
  failReservation: false,
  uploadAttempts: 0,
  billing: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: state.from, rpc: state.rpc },
}));
vi.mock("./billing-public.server", () => ({ isWorkspacePublicBillingAvailable: state.billing }));
vi.mock("./plan.server", () => ({
  getPlan: async () => "free",
  getStorageAllowanceMb: async () => 100,
}));
vi.mock("./posthog.server", () => ({ captureServerEvent: async () => undefined }));

import { commerceTokenHash } from "./commerce-access.server";
import { communitySessionCookieName } from "./community-auth.server";
import { handleCommunityAvatarRequest } from "./community-avatar.server";
import { handleR2StorageRequest } from "./r2-storage.server";
import { reserveProviderUsage } from "./provider-budget.server";

const ACCESS_TOKEN = "a".repeat(43);
const SESSION_TOKEN = "s".repeat(43);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GRANT = {
  id: "grant-one",
  product_id: "product-one",
  creator_id: "owner-one",
  buyer_email: "member@example.com",
  status: "active",
  expires_at: null,
};

function from(table: string) {
  const predicates: Array<(row: Record<string, any>) => boolean> = [];
  let changes: Record<string, any> | null = null;
  const query: any = {
    select: () => query,
    update: (value: Record<string, any>) => {
      changes = value;
      return query;
    },
    eq: (column: string, value: unknown) => {
      predicates.push((row) => row[column] === value);
      return query;
    },
    is: (column: string, value: unknown) => {
      predicates.push((row) => row[column] === value);
      return query;
    },
    gt: (column: string, value: string) => {
      predicates.push((row) => row[column] > value);
      return query;
    },
    maybeSingle: async () => {
      const row = state.tables[table]?.find((candidate) =>
        predicates.every((test) => test(candidate)),
      );
      if (changes && state.failRegistration)
        return { data: null, error: { message: "registration unavailable" } };
      if (row && changes) Object.assign(row, changes);
      return { data: row ?? null, error: null };
    },
  };
  return query;
}

function request(headers: Record<string, string> = {}, body: BodyInit = PNG, suffix = "") {
  return new Request(`https://example.com/api/community/avatar${suffix}`, {
    method: "POST",
    headers: {
      origin: "https://example.com",
      cookie: `${communitySessionCookieName(GRANT.id)}=${SESSION_TOKEN}`,
      "x-bento-community-token": ACCESS_TOKEN,
      "content-type": "image/png",
      "x-bento-file-extension": "png",
      ...headers,
    },
    body,
    duplex: "half",
  } as RequestInit);
}

function bucketFor() {
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    head: vi.fn(async (key: string) =>
      objects.has(key) ? { key, size: objects.get(key)!.byteLength } : null,
    ),
    put: vi.fn(async (key: string, stream: ReadableStream<Uint8Array>, _options: R2PutOptions) => {
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      objects.set(key, bytes);
      return { key, size: bytes.byteLength };
    }),
    delete: vi.fn(async (key: string) => {
      objects.delete(key);
    }),
    list: vi.fn(async () => ({ objects: [], truncated: false, delimitedPrefixes: [] })),
  } as unknown as R2Bucket;
  return { bucket, objects };
}

async function handle(request: Request, bucket?: R2Bucket, extra = {}) {
  return handleCommunityAvatarRequest(
    request,
    { MEDIA_BUCKET: bucket, ...extra },
    { waitUntil: vi.fn() },
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54331");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-local-key");
  state.failRegistration = false;
  state.denyRegistration = false;
  state.failReservation = false;
  state.uploadAttempts = 0;
  state.billing.mockResolvedValue(true);
  state.from.mockImplementation(from);
  state.rpc.mockImplementation(async (name: string, args: Record<string, any>) => {
    if (name === "begin_commerce_community_avatar_upload") {
      if (state.failReservation) return { data: null, error: { message: "unavailable" } };
      return { data: { allowed: ++state.uploadAttempts <= 6 }, error: null };
    }
    if (name === "register_commerce_community_avatar") {
      if (state.failRegistration) return { data: null, error: { message: "unavailable" } };
      const grant = state.tables.commerce_access_grants.find((row) => row.id === args.p_grant_id);
      const session = state.tables.commerce_community_member_sessions.find(
        (row) =>
          row.grant_id === args.p_grant_id &&
          row.token_hash === args.p_session_token_hash &&
          row.email_normalized === args.p_email &&
          row.revoked_at === null &&
          row.expires_at > new Date().toISOString(),
      );
      if (!grant || !session || state.denyRegistration)
        return { data: { registered: false, cleanupKeys: [] }, error: null };
      const cleanupKeys =
        grant.member_avatar_upload_key && grant.member_avatar_upload_key !== grant.member_avatar_key
          ? [grant.member_avatar_upload_key]
          : [];
      Object.assign(grant, {
        member_avatar_upload_url: args.p_url,
        member_avatar_upload_key: args.p_key,
      });
      return { data: { registered: true, cleanupKeys }, error: null };
    }
    return { data: null, error: null };
  });
  state.tables = {
    commerce_access_grants: [{ ...GRANT, token_hash: await commerceTokenHash(ACCESS_TOKEN) }],
    commerce_products: [{ id: "product-one", creator_id: "owner-one", kind: "paid_community" }],
    commerce_community_member_sessions: [
      {
        id: "session-one",
        grant_id: "grant-one",
        token_hash: await commerceTokenHash(SESSION_TOKEN),
        email_normalized: "member@example.com",
        revoked_at: null,
        expires_at: "2099-01-01T00:00:00Z",
      },
    ],
    creator_r2_usage_cache: [
      { user_id: "owner-one", used_bytes: 0, reconciled_at: new Date().toISOString() },
    ],
  };
});

describe("verified member avatar uploads", () => {
  it("uploads through the accounted image gateway and registers only the verified grant's new URL", async () => {
    const { bucket, objects } = bucketFor();
    const response = await handle(
      request(
        {
          authorization: "Bearer unrelated-creator",
          "x-bento-upload-kind": "avatar",
          "x-bento-file-size": "999999999",
          "x-bento-skip-image-optimize": "1",
        },
        PNG,
        "?action=mpu-abort&key=users/foreign/avatar/chosen.png&path=/api/storage/manage",
      ),
      bucket,
    );
    expect(response?.status).toBe(201);
    const result = (await response!.json()) as { avatarUrl: string };
    const key = [...objects.keys()][0];
    expect(key).toMatch(/^users\/owner-one\/image\/[^/]+\.png$/);
    expect(result).toEqual({ avatarUrl: `https://example.com/cdn/${key}` });
    expect([...objects.values()][0]).toEqual(PNG);
    expect(bucket.put).toHaveBeenCalledWith(
      key,
      expect.anything(),
      expect.objectContaining({ customMetadata: { userId: "owner-one", kind: "image" } }),
    );
    expect(state.rpc).toHaveBeenCalledWith("adjust_creator_r2_usage", {
      p_user_id: "owner-one",
      p_delta: 8,
    });
    expect(state.tables.commerce_access_grants[0]).toMatchObject({
      member_avatar_upload_url: result.avatarUrl,
      member_avatar_upload_key: key,
    });
  });

  it.each(["", "https://evil.example", "null"])(
    "requires an explicit same-origin Origin (%s)",
    async (origin) => {
      const { bucket } = bucketFor();
      const response = await handle(request({ origin }), bucket);
      expect(response?.status).toBe(403);
      expect(bucket.put).not.toHaveBeenCalled();
    },
  );

  it.each([
    "missing-cookie",
    "wrong-cookie",
    "foreign-cookie-name",
    "expired-session",
    "revoked-session",
    "foreign-session",
    "changed-email",
    "expired-grant",
    "revoked-grant",
    "foreign-product",
    "non-community",
    "paused-billing",
  ])("denies %s before reading upload bytes", async (scenario) => {
    const headers: Record<string, string> = {};
    const session = state.tables.commerce_community_member_sessions[0];
    const grant = state.tables.commerce_access_grants[0];
    if (scenario === "missing-cookie") headers.cookie = "";
    if (scenario === "wrong-cookie")
      headers.cookie = `${communitySessionCookieName(GRANT.id)}=${"w".repeat(43)}`;
    if (scenario === "foreign-cookie-name")
      headers.cookie = `${communitySessionCookieName("other-grant")}=${SESSION_TOKEN}`;
    if (scenario === "expired-session") session.expires_at = "2000-01-01T00:00:00Z";
    if (scenario === "revoked-session") session.revoked_at = "2026-01-01T00:00:00Z";
    if (scenario === "foreign-session") session.grant_id = "other-grant";
    if (scenario === "changed-email") session.email_normalized = "someone-else@example.com";
    if (scenario === "expired-grant") grant.expires_at = "2000-01-01T00:00:00Z";
    if (scenario === "revoked-grant") grant.status = "revoked";
    if (scenario === "foreign-product")
      state.tables.commerce_products[0].creator_id = "foreign-owner";
    if (scenario === "non-community") state.tables.commerce_products[0].kind = "course";
    if (scenario === "paused-billing") state.billing.mockResolvedValue(false);
    const input = request(headers);
    const { bucket } = bucketFor();
    const response = await handle(input, bucket);
    expect(response?.status).toBe(401);
    expect(input.bodyUsed).toBe(false);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("requires POST and never handles another storage path", async () => {
    expect(
      (await handle(new Request("https://example.com/api/community/avatar"), bucketFor().bucket))
        ?.status,
    ).toBe(405);
    expect(
      await handle(new Request("https://example.com/api/storage/manage"), bucketFor().bucket),
    ).toBeNull();
  });

  it.each([
    ["image/svg+xml", "svg"],
    ["image/gif", "gif"],
    ["multipart/form-data; boundary=x", "png"],
    ["image/png", "jpg"],
    ["image/webp", "png"],
    ["image/avif", "avif"],
  ])("rejects unsupported or mismatched image metadata %s/%s", async (type, extension) => {
    const { bucket } = bucketFor();
    expect(
      (await handle(request({ "content-type": type, "x-bento-file-extension": extension }), bucket))
        ?.status,
    ).toBe(415);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("uses the existing gateway's signature validation", async () => {
    const { bucket } = bucketFor();
    const response = await handle(request({}, new TextEncoder().encode("not a png")), bucket);
    expect(response?.status).toBe(415);
    expect(await response!.json()).toEqual({
      error: "File contents do not match the declared file type",
    });
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("caps undeclared streamed bodies at one MiB", async () => {
    const { bucket } = bucketFor();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024));
        controller.enqueue(PNG);
        controller.close();
      },
    });
    expect((await handle(request({}, body), bucket))?.status).toBe(413);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("accepts the exact one-MiB boundary and derives its accounted size from the bytes", async () => {
    const { bucket, objects } = bucketFor();
    const bytes = new Uint8Array(1024 * 1024);
    bytes.set(PNG);
    expect((await handle(request({ "x-bento-file-size": "1" }, bytes), bucket))?.status).toBe(201);
    expect([...objects.values()][0].byteLength).toBe(1024 * 1024);
    expect(state.rpc).toHaveBeenCalledWith("adjust_creator_r2_usage", {
      p_user_id: "owner-one",
      p_delta: 1024 * 1024,
    });
  });

  it("keeps image transformation budgets and accounts the transformed bytes despite client bypass headers", async () => {
    const { bucket, objects } = bucketFor();
    const output = new Uint8Array([1, 2, 3, 4]);
    const transform = vi.fn(() => ({
      output: async () => ({ response: () => new Response(output) }),
    }));
    const response = await handle(request({ "x-bento-skip-image-optimize": "1" }), bucket, {
      IMAGES: { input: () => ({ transform }) },
    });
    expect(response?.status).toBe(201);
    expect([...objects.keys()][0]).toMatch(/^users\/owner-one\/image\/[^/]+\.webp$/);
    expect([...objects.values()][0]).toEqual(output);
    expect(transform).toHaveBeenCalledWith({ width: 2000, height: 2000, fit: "scale-down" });
    expect(reserveProviderUsage).toHaveBeenCalledWith("image_transformations", 1, {
      workspaceId: "owner-one",
    });
    expect(state.rpc).toHaveBeenCalledWith("adjust_creator_r2_usage", {
      p_user_id: "owner-one",
      p_delta: 4,
    });
  });

  it("does not authorize the general creator upload API with member credentials", async () => {
    const { bucket } = bucketFor();
    const headers = new Headers(request().headers);
    headers.set("x-bento-upload-kind", "image");
    headers.set("x-bento-file-size", "8");
    const response = await handleR2StorageRequest(
      new Request("https://example.com/api/storage/upload", { method: "PUT", headers, body: PNG }),
      { MEDIA_BUCKET: bucket },
      { waitUntil: vi.fn() },
    );
    expect(response?.status).toBe(401);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("preserves quota and rate limiter denial without registering a URL", async () => {
    const { bucket } = bucketFor();
    state.tables.creator_r2_usage_cache[0].used_bytes = 100 * 1024 * 1024;
    expect((await handle(request(), bucket))?.status).toBe(413);
    const response = await handle(request(), bucket, {
      UPLOAD_RATE_LIMITER: { limit: async () => ({ success: false }) },
    });
    expect(response?.status).toBe(429);
    expect(response?.headers.get("retry-after")).toBe("60");
    expect(await response!.json()).toEqual({ error: "Upload rate limit exceeded" });
    expect(state.tables.commerce_access_grants[0].member_avatar_upload_key).toBeUndefined();
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("deletes only the newly created image and reverses its accounted size when registration fails", async () => {
    const { bucket, objects } = bucketFor();
    objects.set("users/owner-one/image/previous.png", PNG);
    state.failRegistration = true;
    expect((await handle(request(), bucket))?.status).toBe(500);
    expect([...objects.keys()]).toEqual(["users/owner-one/image/previous.png"]);
    expect(bucket.delete).toHaveBeenCalledTimes(1);
    expect(state.rpc).toHaveBeenLastCalledWith("adjust_creator_r2_usage", {
      p_user_id: "owner-one",
      p_delta: -8,
    });
  });

  it("never releases quota if deleting an unregistered upload fails", async () => {
    const { bucket, objects } = bucketFor();
    state.failRegistration = true;
    vi.mocked(bucket.delete).mockRejectedValue(new Error("storage unavailable"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await handle(request(), bucket))?.status).toBe(500);
    expect(objects.size).toBe(1);
    expect(
      state.rpc.mock.calls.filter(([name]) => name === "adjust_creator_r2_usage"),
    ).toHaveLength(1);
    expect(state.rpc).toHaveBeenCalledWith("adjust_creator_r2_usage", {
      p_user_id: "owner-one",
      p_delta: 8,
    });
    expect(log).toHaveBeenCalledWith("[community-avatar] cleanup failed");
    log.mockRestore();
  });

  it("reserves a grant and verified session scoped daily attempt before storing bytes", async () => {
    const { bucket } = bucketFor();
    expect((await handle(request(), bucket))?.status).toBe(201);
    expect(state.rpc).toHaveBeenCalledWith("begin_commerce_community_avatar_upload", {
      p_grant_id: "grant-one",
      p_email: "member@example.com",
      p_session_token_hash: await commerceTokenHash(SESSION_TOKEN),
    });
    const reservationOrder = state.rpc.mock.invocationCallOrder[0];
    expect(reservationOrder).toBeLessThan(vi.mocked(bucket.put).mock.invocationCallOrder[0]);
    expect(state.rpc).toHaveBeenCalledWith(
      "register_commerce_community_avatar",
      expect.objectContaining({
        p_grant_id: "grant-one",
        p_email: "member@example.com",
        p_session_token_hash: await commerceTokenHash(SESSION_TOKEN),
        p_key: expect.stringMatching(/^users\/owner-one\/image\//),
      }),
    );
  });

  it("uses this community's verified cookie when another community is also signed in", async () => {
    const { bucket } = bucketFor();
    const cookie = `${communitySessionCookieName("other-grant")}=${"o".repeat(43)}; ${communitySessionCookieName(GRANT.id)}=${SESSION_TOKEN}`;
    expect((await handle(request({ cookie }), bucket))?.status).toBe(201);
    expect(state.rpc).toHaveBeenCalledWith("begin_commerce_community_avatar_upload", {
      p_grant_id: "grant-one",
      p_email: "member@example.com",
      p_session_token_hash: await commerceTokenHash(SESSION_TOKEN),
    });
  });

  it("allows six daily uploads and removes superseded pending objects rather than consuming unbounded creator storage", async () => {
    const { bucket, objects } = bucketFor();
    for (let index = 0; index < 6; index++) {
      expect((await handle(request(), bucket))?.status).toBe(201);
      expect(objects.size).toBe(1);
    }
    expect((await handle(request(), bucket))?.status).toBe(429);
    expect(bucket.put).toHaveBeenCalledTimes(6);
    expect(bucket.delete).toHaveBeenCalledTimes(5);
  });

  it("does not refund daily attempts after rejected file signatures", async () => {
    const { bucket } = bucketFor();
    for (let index = 0; index < 6; index++) {
      expect((await handle(request({}, new Uint8Array([1, 2, 3])), bucket))?.status).toBe(415);
    }
    expect((await handle(request(), bucket))?.status).toBe(429);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("preserves the current avatar while replacing an abandoned pending image", async () => {
    const { bucket, objects } = bucketFor();
    const currentKey = "users/owner-one/image/current.png";
    objects.set(currentKey, PNG);
    Object.assign(state.tables.commerce_access_grants[0], {
      member_avatar_key: currentKey,
      member_avatar_url: `https://example.com/cdn/${currentKey}`,
    });
    expect((await handle(request(), bucket))?.status).toBe(201);
    const oldPending = state.tables.commerce_access_grants[0].member_avatar_upload_key;
    expect((await handle(request(), bucket))?.status).toBe(201);
    expect(objects.has(currentKey)).toBe(true);
    expect(objects.has(oldPending)).toBe(false);
    expect(objects.size).toBe(2);
  });

  it("fails closed without storing if daily reservation is unavailable", async () => {
    const { bucket } = bucketFor();
    state.failReservation = true;
    expect((await handle(request(), bucket))?.status).toBe(503);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("cleans only the new upload if the verified session is revoked during storage", async () => {
    const { bucket, objects } = bucketFor();
    const put = vi.mocked(bucket.put).getMockImplementation()!;
    vi.mocked(bucket.put).mockImplementation(async (...args) => {
      const stored = await put(...args);
      state.tables.commerce_community_member_sessions[0].revoked_at = new Date().toISOString();
      return stored;
    });
    expect((await handle(request(), bucket))?.status).toBe(401);
    expect(objects.size).toBe(0);
    expect(state.tables.commerce_access_grants[0].member_avatar_upload_key).toBeUndefined();
  });

  it("fails cleanly when storage or authentication configuration is absent", async () => {
    expect((await handle(request()))?.status).toBe(503);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect((await handle(request(), bucketFor().bucket))?.status).toBe(503);
    expect(state.from).not.toHaveBeenCalled();
  });
});

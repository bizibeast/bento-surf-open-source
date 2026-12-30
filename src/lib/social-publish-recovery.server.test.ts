/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  target: {} as any,
  changes: [] as any[],
  attempts: [] as any[],
  email: vi.fn(),
  membership: { auth_user_id: "owner" } as { auth_user_id: string } | null,
  membershipError: null as { message: string } | null,
  authLookups: [] as string[],
  filters: [] as unknown[][],
  failCompletionSave: false,
}));
vi.mock("./plan.server", () => ({ getPlan: async () => "creator_plus" }));
vi.mock("./plans", () => ({ planHasEntitlement: () => true }));
vi.mock("./secret-crypto.server", () => ({ decryptServerSecret: async () => "token" }));
vi.mock("./social-token-refresh.server", () => ({ withSocialTokenRefresh: async () => "token" }));
vi.mock("./provider-budget.server", () => ({
  withProviderBudgetWorkspace: async (_workspace: string, work: () => Promise<unknown>) => work(),
  reserveProviderUsage: async () => {},
  ProviderBudgetError: class extends Error {},
}));
vi.mock("./email.server", () => ({ enqueueEmail: state.email }));
vi.mock("./scheduled-instagram-auto-dm.server", () => ({
  activateScheduledInstagramAutoDm: async () => {},
  reconcileScheduledInstagramAutoDms: async () => {},
}));
vi.mock("./scheduled-post-auto-dm.server", () => ({
  activateScheduledPostAutoDm: async () => {},
  reconcileScheduledPostAutoDms: async () => {},
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        getUserById: async (id: string) => {
          state.authLookups.push(id);
          return { data: { user: { email: "owner@example.com" } } };
        },
      },
    },
    from(table: string) {
      let values: any;
      const chain: any = {
        select: () => chain,
        eq: (field: string, value: unknown) => {
          state.filters.push([table, field, value]);
          return chain;
        },
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        update: (v: any) => {
          values = v;
          state.changes.push({ table, ...v });
          return chain;
        },
        insert: (v: any) => {
          state.attempts.push(v);
          return chain;
        },
        maybeSingle: async () => ({
          data:
            table === "workspace_memberships"
              ? state.membership
              : values
                ? { id: "target" }
                : { ...state.target },
          error:
            table === "workspace_memberships"
              ? state.membershipError
              : state.failCompletionSave && values?.status === "published"
                ? { message: "Database unavailable" }
                : null,
        }),
        then: (resolve: any) =>
          Promise.resolve({
            data: values ? [] : [{ status: "failed" }],
            error:
              state.failCompletionSave && values?.status === "published"
                ? { message: "Database unavailable" }
                : null,
          }).then(resolve),
      };
      return chain;
    },
  },
}));
import { processSocialPublishMessage } from "./social-publisher.server";
const message = { kind: "social_publish" as const, targetId: "target", idempotencyKey: "cycle-1" };
beforeEach(() => {
  state.changes = [];
  state.attempts = [];
  state.membership = { auth_user_id: "owner" };
  state.membershipError = null;
  state.authLookups = [];
  state.filters = [];
  state.failCompletionSave = false;
  state.email.mockReset().mockResolvedValue({ id: "email" });
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-22T13:04:00Z"));
  state.target = {
    id: "target",
    post_id: "post",
    idempotency_key: "cycle-1",
    status: "queued",
    provider: "instagram",
    attempt_count: 1,
    created_at: "2026-10-20T20:11:52Z",
    retry_started_at: null,
    processing_started_at: "2026-10-22T13:02:20Z",
    remote_post_id: "container",
    post: {
      user_id: "owner",
      title: "A useful post",
      status: "publishing",
      scheduled_at: "2026-10-22T13:00:00Z",
    },
    connection: {
      user_id: "owner",
      provider: "instagram",
      provider_user_id: "account",
      access_token: "encrypted",
      status: "active",
    },
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("social publishing recovery", () => {
  it.each([
    { config_issue: "CAPTION_NOT_ATTACHED" },
    { config_issue: "USER_TAGGING_FAILURE" },
    { caption_add_on_attachment_status: "POLL_CREATION_FAILURE" },
  ])(
    "flags Instagram partial success and retains the published ID without retrying",
    async (issue) => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ status_code: "FINISHED" }))
          .mockResolvedValueOnce(Response.json({ id: "partially-published", ...issue })),
      );
      await processSocialPublishMessage(message);
      expect(state.changes).toContainEqual(
        expect.objectContaining({
          status: "outcome_unknown",
          remote_post_id: "partially-published",
          last_error_code: "published_incomplete",
          next_attempt_at: null,
          last_error_message: expect.stringMatching(/published.*without|published.*missing/i),
        }),
      );
      expect(state.attempts.some((attempt) => attempt.outcome === "published")).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it("does not build an Instagram carousel when a child upload has no valid ID", async () => {
    state.target.remote_post_id = null;
    state.target.post.body = "Both videos belong in this carousel";
    const video = {
      key: "video.mp4",
      url: "https://bento.surf/video.mp4",
      name: "video.mp4",
      mimeType: "video/mp4",
      size: 3,
    };
    state.target.post.media = [video, video];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ id: "child-1" }))
        .mockResolvedValueOnce(Response.json({ id: {} }))
        .mockResolvedValueOnce(Response.json({ id: "incomplete-carousel" })),
    );
    await processSocialPublishMessage(message);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      state.changes.some(
        (change) => change.status === "processing" || change.status === "published",
      ),
    ).toBe(false);
  });

  it("requires review instead of resuming a prematurely completed YouTube upload", async () => {
    const total = 3 * 1024 ** 2;
    state.target.provider = "youtube";
    state.target.connection.provider = "youtube";
    state.target.remote_post_id = null;
    state.target.post.body = "Full description";
    state.target.post.media = [
      {
        key: "video.mp4",
        url: "https://bento.surf/video.mp4",
        name: "video.mp4",
        mimeType: "video/mp4",
        size: total,
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "https://bento.surf/video.mp4")
          return new Response(new Uint8Array(total), {
            headers: { "content-type": "video/mp4", "content-length": String(total) },
          });
        if (url.includes("uploadType=resumable"))
          return new Response(null, {
            headers: { location: "https://www.googleapis.com/upload/session" },
          });
        return Response.json({ id: "premature-video" });
      }),
    );
    await processSocialPublishMessage(message);
    expect(state.changes).toContainEqual(
      expect.objectContaining({
        status: "outcome_unknown",
        last_error_code: "upload_completion_unconfirmed",
        next_attempt_at: null,
      }),
    );
    expect(state.changes.some((change) => change.status === "published")).toBe(false);
  });

  it.each(["instagram", "facebook", "threads", "tiktok", "linkedin", "twitter", "youtube"])(
    "sends the entire destination-specific %s copy through its actual API encoding",
    async (provider) => {
      const caption =
        "First (full) [paragraph] & #topic @literal <3 + 100%\n\nहिन्दी 🙂 https://example.com/?a=1&b=2\nFINAL PARAGRAPH";
      const linkedInCaption =
        "First \\(full\\) \\[paragraph\\] & \\#topic \\@literal \\<3 + 100%\n\nहिन्दी 🙂 https://example.com/?a=1&b=2\nFINAL PARAGRAPH";
      // YouTube disallows angle brackets; the other providers receive them literally.
      const destinationCaption = provider === "youtube" ? caption.replace("<3", "love") : caption;
      const video = {
        key: "video.mp4",
        url: "https://bento.surf/video.mp4",
        name: "video.mp4",
        mimeType: "video/mp4",
        size: 3,
      };
      state.target.provider = provider;
      state.target.connection.provider = provider;
      state.target.remote_post_id = null;
      state.target.post.body = "Shared copy must not replace the destination copy";
      state.target.post.media = ["instagram", "tiktok", "youtube"].includes(provider)
        ? [video]
        : [];
      state.target.provider_settings = {
        bodyOverride: destinationCaption,
        privacyLevel: "SELF_ONLY",
      };
      const requests: { url: string; init?: RequestInit }[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          requests.push({ url, init });
          if (url === video.url)
            return new Response(new Uint8Array([1, 2, 3]), {
              headers: { "content-type": "video/mp4", "content-length": "3" },
            });
          if (url.includes("creator_info/query"))
            return Response.json({ data: { privacy_level_options: ["SELF_ONLY"] } });
          if (url.includes("uploadType=resumable"))
            return new Response(null, {
              headers: { location: "https://www.googleapis.com/upload/session" },
            });
          return Response.json({
            id: "accepted",
            data: { id: "accepted", publish_id: "accepted" },
          });
        }),
      );
      await processSocialPublishMessage(message);
      const request = requests.find(({ url }) =>
        provider === "youtube"
          ? url.includes("uploadType=resumable")
          : provider === "tiktok"
            ? url.includes("/video/init/")
            : provider === "linkedin"
              ? url.endsWith("/rest/posts")
              : provider === "twitter"
                ? url.endsWith("/2/tweets")
                : url.endsWith(
                    provider === "instagram"
                      ? "/media"
                      : provider === "threads"
                        ? "/threads"
                        : "/feed",
                  ),
      );
      expect(request).toBeDefined();
      if (["instagram", "facebook", "threads"].includes(provider)) {
        const form = new URLSearchParams(request!.init!.body as URLSearchParams);
        expect(
          form.get(
            provider === "instagram" ? "caption" : provider === "threads" ? "text" : "message",
          ),
        ).toBe(destinationCaption);
      } else {
        const payload = JSON.parse(request!.init!.body as string);
        expect(
          provider === "linkedin"
            ? payload.commentary
            : provider === "twitter"
              ? payload.text
              : provider === "tiktok"
                ? payload.post_info.title
                : payload.snippet.description,
        ).toBe(provider === "linkedin" ? linkedInCaption : destinationCaption);
      }
      expect(state.changes).toContainEqual(
        expect.objectContaining({
          status: ["instagram", "threads", "tiktok"].includes(provider)
            ? "processing"
            : "published",
          remote_post_id: "accepted",
        }),
      );
    },
  );

  it("preserves the accepted post ID when recording completion fails", async () => {
    state.failCompletionSave = true;
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ status_code: "FINISHED" }))
        .mockResolvedValueOnce(Response.json({ id: "accepted-post" })),
    );
    await processSocialPublishMessage(message);
    expect(state.changes).toContainEqual(
      expect.objectContaining({
        status: "outcome_unknown",
        remote_post_id: "accepted-post",
      }),
    );
    expect(state.attempts.some((attempt) => attempt.outcome === "published")).toBe(false);
  });

  it.each([
    ["facebook", 11, "image/jpeg"],
    ["facebook", 2, "video/mp4"],
    ["threads", 21, "image/jpeg"],
    ["threads", 2, "video/mp4"],
    ["instagram", 21, "image/jpeg"],
    ["linkedin", 21, "image/jpeg"],
    ["twitter", 21, "image/jpeg"],
    ["tiktok", 36, "image/jpeg"],
    ["youtube", 2, "video/mp4"],
    ["linkedin", 1, "audio/mpeg"],
    ["twitter", 1, "audio/mpeg"],
    ["tiktok", 1, "audio/mpeg"],
  ])(
    "stops invalid queued %s media before any provider request",
    async (provider, count, mimeType) => {
      state.target.provider = provider;
      state.target.connection.provider = provider;
      state.target.remote_post_id = null;
      state.target.provider_settings = { privacyLevel: "SELF_ONLY" };
      state.target.post.body = "Keep my entire caption";
      state.target.post.media = Array.from({ length: Number(count) }, () => ({
        key: "users/owner/image/file.jpg",
        url: "https://bento.surf/file.jpg",
        name: "file.jpg",
        mimeType,
        size: 100,
      }));
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: "would-publish" })));
      await processSocialPublishMessage(message);
      expect(fetch).not.toHaveBeenCalled();
      expect(state.changes).toContainEqual(
        expect.objectContaining({
          status: "failed",
          last_error_code: "invalid_content",
        }),
      );
    },
  );

  it("resumes a Threads carousel with the saved order and destination caption", async () => {
    state.target.provider = state.target.connection.provider = "threads";
    state.target.remote_post_id = "children:24,12";
    state.target.post.body = "Shared";
    state.target.provider_settings = { bodyOverride: "Threads caption" };
    const requests = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ status: "FINISHED" }))
      .mockResolvedValueOnce(Response.json({ status: "FINISHED" }))
      .mockResolvedValueOnce(Response.json({ id: "parent" }));
    vi.stubGlobal("fetch", requests);
    await processSocialPublishMessage(message);
    expect(requests).toHaveBeenCalledTimes(3);
    const params = new URLSearchParams(requests.mock.calls[2][1].body);
    expect(params.get("children")).toBe("24,12");
    expect(params.get("text")).toBe("Threads caption");
    expect(state.changes).toContainEqual(
      expect.objectContaining({ status: "processing", remote_post_id: "parent" }),
    );
  });

  it.each(["instagram", "threads"])(
    "waits for explicit %s readiness before publishing",
    async (provider) => {
      state.target.provider = provider;
      state.target.connection.provider = provider;
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
      await processSocialPublishMessage(message);
      expect(fetch).toHaveBeenCalledOnce();
      expect(state.changes).toContainEqual(expect.objectContaining({ status: "processing" }));
      expect(state.attempts.some((attempt) => attempt.outcome === "published")).toBe(false);
    },
  );

  it.each([{}, { id: {} }, { id: "   " }])(
    "never reports an empty or malformed publish receipt as success",
    async (receipt) => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ status_code: "FINISHED" }))
          .mockResolvedValueOnce(Response.json(receipt)),
      );
      await processSocialPublishMessage(message);
      expect(state.changes).toContainEqual(
        expect.objectContaining({
          status: "outcome_unknown",
          last_error_code: "outcome_unknown",
        }),
      );
      expect(state.changes.some((change) => change.status === "published")).toBe(false);
      expect(state.attempts.some((attempt) => attempt.outcome === "published")).toBe(false);
    },
  );

  it.each(["network", "server"])(
    "does not automatically repeat an ambiguous %s publish",
    async (failure) => {
      const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status_code: "FINISHED" }));
      if (failure === "network") fetcher.mockRejectedValueOnce(new TypeError("fetch failed"));
      else
        fetcher.mockResolvedValueOnce(
          Response.json({ error: { message: "Upstream failed" } }, { status: 503 }),
        );
      vi.stubGlobal("fetch", fetcher);
      await processSocialPublishMessage(message);
      expect(state.changes).toContainEqual(expect.objectContaining({ status: "outcome_unknown" }));
      expect(state.changes.some((change) => change.status === "retrying")).toBe(false);
    },
  );

  it("delivers secondary-workspace failures to the active owner's auth account and preserves workspace context", async () => {
    state.target.post.user_id = "secondary-workspace";
    state.target.connection.user_id = "secondary-workspace";
    state.target.processing_started_at = "2026-10-21T12:00:00Z";
    state.membership = { auth_user_id: "owner-auth-account" };
    await processSocialPublishMessage(message);
    expect(state.authLookups).toEqual(["owner-auth-account"]);
    expect(state.filters).toEqual(
      expect.arrayContaining([
        ["workspace_memberships", "workspace_id", "secondary-workspace"],
        ["workspace_memberships", "role", "owner"],
        ["workspace_memberships", "status", "active"],
      ]),
    );
    expect(state.email).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientEmail: "owner@example.com",
        userId: "owner-auth-account",
        eventKey: "social-publish-failed:target:cycle-1",
        payload: expect.objectContaining({ workspaceId: "secondary-workspace" }),
      }),
    );
  });
  it.each([null, { message: "membership unavailable" }])(
    "does not guess a recipient when active ownership is missing or unavailable",
    async (error) => {
      state.target.post.user_id = "secondary-workspace";
      state.target.processing_started_at = "2026-10-21T12:00:00Z";
      state.membership = null;
      state.membershipError = error;
      await processSocialPublishMessage(message);
      expect(state.authLookups).toEqual([]);
      expect(state.email).not.toHaveBeenCalled();
      expect(state.changes).toContainEqual(
        expect.objectContaining({ failure_notification_pending: true }),
      );
      expect(state.changes.some((v) => v.failure_notification_pending === false)).toBe(false);
    },
  );

  it("does not expire a newly uploaded container just because its draft is two days old", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ status_code: "IN_PROGRESS" }));
    vi.stubGlobal("fetch", fetcher);
    await processSocialPublishMessage(message);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(state.changes).toContainEqual(
      expect.objectContaining({
        status: "processing",
        processing_started_at: "2026-10-22T13:02:20Z",
      }),
    );
    expect(state.changes.some((v) => v.last_error_code === "processing_timeout")).toBe(false);
  });
  it("records a real processing timeout and reliably queues an owner notification", async () => {
    state.target.processing_started_at = "2026-10-21T12:00:00Z";
    vi.stubGlobal("fetch", vi.fn());
    await processSocialPublishMessage(message);
    expect(fetch).not.toHaveBeenCalled();
    expect(state.changes).toContainEqual(
      expect.objectContaining({
        status: "failed",
        failure_notification_pending: true,
        last_error_code: "processing_timeout",
      }),
    );
    expect(state.email).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: "social-publish-failed:target:cycle-1",
        recipientEmail: "owner@example.com",
        userId: "owner",
        eventType: "social_publish_failed",
        payload: expect.objectContaining({ postTitle: "A useful post" }),
      }),
    );
    expect(state.attempts).toContainEqual(
      expect.objectContaining({ outcome: "failed", error_code: "processing_timeout" }),
    );
  });
  it("retains notification work if email enqueue fails without retrying the paid publish", async () => {
    state.target.processing_started_at = "2026-10-21T12:00:00Z";
    state.email.mockRejectedValue(new Error("outbox unavailable"));
    await expect(processSocialPublishMessage(message)).resolves.toBeUndefined();
    expect(state.changes.some((v) => v.failure_notification_pending === false)).toBe(false);
  });
  it("does not publish an already-published Meta container a second time", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ status_code: "PUBLISHED" })));
    await processSocialPublishMessage(message);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(state.changes).toContainEqual(expect.objectContaining({ status: "outcome_unknown" }));
  });
});

describe("TikTok photo recovery", () => {
  it.each(["FAILED", "PROCESSING_DOWNLOAD", "PUBLISH_COMPLETE"])(
    "handles manual retry of a %s receipt",
    async (status) => {
      state.target.provider = state.target.connection.provider = "tiktok";
      state.target.retry_started_at = "2026-10-22T13:03:00Z";
      state.target.processing_started_at = null;
      state.target.attempt_count = 0;
      state.target.provider_settings = { privacyLevel: "SELF_ONLY" };
      state.target.post.body = "Original caption";
      state.target.post.media = [1, 2].map((i) => ({
        key: "users/owner/image/" + i + ".jpg",
        url: "https://bento.surf/cdn/users/owner/image/" + i + ".jpg",
        name: i + ".jpg",
        mimeType: "image/jpeg",
        size: 23,
      }));
      const previous = globalThis.__env__;
      const bytes = Uint8Array.from([
        255, 216, 255, 224, 0, 4, 0, 0, 255, 192, 0, 11, 8, 5, 70, 4, 56, 1, 1, 17, 0, 255, 217,
      ]);
      globalThis.__env__ = {
        MEDIA_BUCKET: {
          head: async (key: string) =>
            key.includes("social-variants") ? null : { size: bytes.length, etag: "v1" },
          get: async () => ({ size: bytes.length, body: new Response(bytes).body }),
        },
      } as unknown as Env;
      const requests = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            data: {
              status,
              fail_reason: "picture_size_check_failed",
              publicaly_available_post_id: ["live"],
            },
          }),
        )
        .mockResolvedValueOnce(Response.json({ data: { privacy_level_options: ["SELF_ONLY"] } }))
        .mockResolvedValueOnce(Response.json({ data: { publish_id: "new-job" } }));
      vi.stubGlobal("fetch", requests);
      try {
        await processSocialPublishMessage(message);
        expect(requests).toHaveBeenCalledTimes(status === "FAILED" ? 3 : 1);
        if (status === "FAILED") {
          const payload = JSON.parse(requests.mock.calls[2][1].body);
          expect(payload.source_info.photo_images).toHaveLength(2);
          expect(payload.post_info.description).toBe("Original caption");
          expect(state.changes).toContainEqual(
            expect.objectContaining({ status: "processing", remote_post_id: "new-job" }),
          );
        }
      } finally {
        globalThis.__env__ = previous;
      }
    },
  );
});

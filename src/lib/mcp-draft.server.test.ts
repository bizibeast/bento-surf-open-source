import { webcrypto } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn(), rate: vi.fn(), owns: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
vi.mock("./plan.server", () => ({ requirePlanEntitlement: mocks.access }));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: mocks.rate }));
vi.mock("./social-scheduler.functions", () => ({ mediaBelongsToCreator: mocks.owns }));
import { saveMcpDraftForUser } from "./mcp-draft.server";
const userId = "11111111-1111-4111-8111-111111111111";
const postId = "22222222-2222-4222-8222-222222222222";
const input = {
  body: "My Instagram script",
  connectionIds: [],
  scheduledAt: null,
  asDraft: true,
  clientRequestId: "morning-ig-1",
  contentKind: "script",
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Drafts cannot call providers");
    }),
  );
  mocks.owns.mockReturnValue(true);
  mocks.rpc.mockResolvedValue({
    data: [{ saved_post_id: postId, post_status: "draft", replayed: false }],
    error: null,
  });
});
afterEach(() => vi.unstubAllGlobals());
describe("external assistant drafts", () => {
  it("saves a text-only script with evidence and returns a review link without provider calls", async () => {
    const result = await saveMcpDraftForUser(userId, {
      ...input,
      evidence: { brainDocumentIds: [postId] },
    });
    expect(result).toMatchObject({
      id: postId,
      status: "draft",
      replayed: false,
      contentKind: "script",
      clientRequestId: input.clientRequestId,
    });
    expect(result.reviewUrl).toContain(`/post-scheduler?postId=${postId}`);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "save_mcp_draft_atomic",
      expect.objectContaining({
        p_user_id: userId,
        p_connection_ids: [],
        p_media: [],
        p_request_id: input.clientRequestId,
        p_evidence: { brainDocumentIds: [postId], brainSourceIds: [], analyticsPostIds: [] },
      }),
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.access.mock.calls.map((call) => call[1])).toEqual([
      "postScheduler",
      "mcpSocialAutomation",
    ]);
  });
  it("normalizes retries and returns the saved current status without another scheduler call", async () => {
    await saveMcpDraftForUser(userId, input);
    const hash = mocks.rpc.mock.calls[0][1].p_request_hash;
    mocks.rpc.mockResolvedValueOnce({
      data: [{ saved_post_id: postId, post_status: "scheduled", replayed: true }],
      error: null,
    });
    expect(
      await saveMcpDraftForUser(userId, {
        contentKind: "script",
        clientRequestId: input.clientRequestId,
        asDraft: true,
        scheduledAt: null,
        body: input.body,
        media: [],
        connectionIds: [],
        providerSettings: {},
      }),
    ).toMatchObject({ id: postId, status: "scheduled", replayed: true });
    expect(mocks.rpc.mock.calls[1][1].p_request_hash).toBe(hash);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    ["23505", "different draft content"],
    ["P0002", "deleted"],
    ["42501", "unavailable in this workspace"],
    ["XX000", "same clientRequestId"],
  ])("returns an actionable %s failure", async (code, message) => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code } });
    await expect(saveMcpDraftForUser(userId, input)).rejects.toThrow(message);
  });
  it.each([
    { publishNow: true },
    { scheduledAt: "2030-01-01T12:00:00Z" },
    { id: postId },
    { asDraft: false },
  ])("rejects non-draft intent before storage: %j", async (extra) => {
    await expect(saveMcpDraftForUser(userId, { ...input, ...extra })).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("denies unavailable entitlements before writing", async () => {
    mocks.access.mockRejectedValueOnce(new Error("Creator required"));
    await expect(saveMcpDraftForUser(userId, input)).rejects.toThrow("Creator required");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("denies rate limited writes", async () => {
    mocks.rate.mockRejectedValueOnce(new Error("Too many drafts"));
    await expect(saveMcpDraftForUser(userId, input)).rejects.toThrow("Too many drafts");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

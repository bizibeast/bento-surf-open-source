import { beforeEach, describe, expect, it, vi } from "vitest";
import { creativeTemplate } from "./creative-studio";
const mocks = vi.hoisted(() => ({
  head: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  entitlement: vi.fn(),
  steps: [] as unknown[][],
  result: { data: null, error: null } as { data: unknown; error: unknown },
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock("./plan.server", () => ({
  requirePlanEntitlement: mocks.entitlement,
  hasPlanEntitlement: vi.fn().mockResolvedValue(false),
}));
vi.mock("./r2-storage.server", () => ({
  getMediaBucket: () => ({ head: mocks.head }),
  mediaObjectUrl: (key: string) => "https://media.test/" + key,
  validateMediaObjectKey: (key: string) => /^users\/[a-f0-9-]+\/(image|video)\/[\w.-]+$/.test(key),
}));
import {
  ownedCreativeAsset,
  getCreativeProjectForUser,
  saveCreativeProjectForUser,
  attachCreativeOutputs,
  saveCreativeStyleForUser,
  saveCreativeIdeaForUser,
} from "./creative-studio.server";
const user = "89e584ed-4ac4-4ee6-8af9-37ae8e8a505b",
  other = "692b3558-53d4-49bd-bef7-bd4cc95fd240",
  id = "9454b911-bc04-4988-a7cb-dd2bb91e1fb3";
const row = () => ({
  id,
  user_id: user,
  title: "Test",
  template_id: "thumbnail-editorial",
  document: creativeTemplate("thumbnail-editorial"),
  revision: 2,
  outputs: [],
  output_revision: null,
  created_at: "2026-12-10",
  updated_at: "2026-12-10",
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.steps = [];
  mocks.result = { data: row(), error: null };
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "update", "delete", "order", "limit", "insert"])
    chain[method] = (...args: unknown[]) => {
      mocks.steps.push([method, ...args]);
      return chain;
    };
  chain.maybeSingle = async () => mocks.result;
  mocks.from.mockReturnValue(chain);
  mocks.head.mockResolvedValue({ size: 1000, httpMetadata: { contentType: "image/png" } });
  mocks.rpc.mockResolvedValue({ data: { ...row(), revision: 3 }, error: null });
});
describe("creative workspace boundaries and revisions", () => {
  it("requires an exact version and private ownership when updating planner research", async () => {
    await expect(
      saveCreativeIdeaForUser(user, { id, title: "Plan", content: "Notes" }),
    ).rejects.toThrow("updatedAt");
    expect(mocks.from).not.toHaveBeenCalled();
    mocks.result = { data: null, error: null };
    await expect(
      saveCreativeIdeaForUser(user, {
        id,
        expectedUpdatedAt: "2026-12-10T12:00:00Z",
        title: "Plan",
        content: "Notes",
      }),
    ).rejects.toThrow("changed");
    for (const pair of [
      ["user_id", user],
      ["id", id],
      ["updated_at", "2026-12-10T12:00:00Z"],
      ["kind", "inspiration"],
      ["locked", false],
    ])
      expect(mocks.steps).toContainEqual(["eq", ...pair]);
  });
  it("scopes every project read to the trusted workspace", async () => {
    await getCreativeProjectForUser(user, id);
    expect(mocks.steps).toContainEqual(["eq", "user_id", user]);
    expect(mocks.steps).toContainEqual(["eq", "id", id]);
    expect(mocks.entitlement).toHaveBeenCalledWith(user, "mcpSocialAutomation", expect.any(String));
  });
  it("rejects another workspace asset before reading storage", async () => {
    await expect(ownedCreativeAsset(user, `users/${other}/image/a.png`)).rejects.toThrow("owned");
    expect(mocks.head).not.toHaveBeenCalled();
  });
  it("rejects missing files, oversized files, and the wrong media type", async () => {
    for (const object of [
      null,
      { size: 300 * 1024 * 1024, httpMetadata: { contentType: "video/mp4" } },
      { size: 100, httpMetadata: { contentType: "text/html" } },
    ]) {
      mocks.head.mockResolvedValue(object);
      await expect(ownedCreativeAsset(user, `users/${user}/image/a.png`)).rejects.toThrow();
    }
    mocks.head.mockResolvedValue({ size: 100, httpMetadata: { contentType: "image/png" } });
    await expect(ownedCreativeAsset(user, `users/${user}/image/a.png`, "video")).rejects.toThrow(
      "video",
    );
  });
  it("refuses a stale edit before writing the database", async () => {
    await expect(
      saveCreativeProjectForUser(user, {
        id,
        expectedRevision: 1,
        title: "Test",
        templateId: "thumbnail-editorial",
        document: creativeTemplate("thumbnail-editorial"),
      }),
    ).rejects.toThrow("changed");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("uses the atomic revision-checked save RPC", async () => {
    await saveCreativeProjectForUser(user, {
      id,
      expectedRevision: 2,
      title: "New",
      templateId: "thumbnail-editorial",
      document: creativeTemplate("thumbnail-editorial"),
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      "save_creative_project",
      expect.objectContaining({ p_user_id: user, p_revision: 2, p_id: id }),
    );
  });
  it("refuses stale, duplicated, foreign, and original-source exports", async () => {
    await expect(attachCreativeOutputs(user, id, 1, [])).rejects.toThrow("older revision");
    await expect(attachCreativeOutputs(user, id, 2, ["a", "a"])).rejects.toThrow("exactly 1");
    await expect(
      attachCreativeOutputs(user, id, 2, [`users/${other}/image/a.png`]),
    ).rejects.toThrow("owned");
    const source = `users/${user}/image/a.png`;
    mocks.result = {
      data: {
        ...row(),
        document: { ...creativeTemplate("thumbnail-editorial"), imageKey: source },
      },
      error: null,
    };
    await expect(attachCreativeOutputs(user, id, 2, [source])).rejects.toThrow("source media");
  });
  it("checks the revision again when attaching a completed render", async () => {
    await attachCreativeOutputs(user, id, 2, [`users/${user}/image/export.png`]);
    expect(mocks.steps).toContainEqual(["eq", "revision", 2]);
    expect(mocks.steps).toContainEqual(["eq", "user_id", user]);
    mocks.result = { data: null, error: null };
    await expect(
      attachCreativeOutputs(user, id, 2, [`users/${user}/image/export.png`]),
    ).rejects.toThrow("unavailable");
  });
  it("checks saved style reference ownership before the atomic write", async () => {
    await expect(
      saveCreativeStyleForUser(user, {
        id,
        expectedRevision: 0,
        style: {
          ...creativeTemplate("thumbnail-editorial").style,
          referenceKeys: [`users/${other}/image/a.png`],
        },
      }),
    ).rejects.toThrow("owned");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

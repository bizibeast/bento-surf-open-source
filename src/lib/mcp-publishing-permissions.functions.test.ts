/* eslint-disable @typescript-eslint/no-explicit-any -- Server-function and database boundary fakes. */
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  row: null as any,
  error: null as any,
  upsert: vi.fn(),
  eq: vi.fn(),
  context: {
    userId: "workspace",
    authUserId: "owner",
    workspaceSession: { workspace: { status: "active" } },
  },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse = (input: any) => input;
    const builder: any = {
      middleware: () => builder,
      validator: (fn: any) => {
        parse = fn;
        return builder;
      },
      handler: (handler: any) => async (input?: any) =>
        handler({ context: mocks.context, data: parse(input?.data) }),
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const query: any = {
        select: () => query,
        eq: (...args: any[]) => {
          mocks.eq(...args);
          return query;
        },
        maybeSingle: async () => ({ data: mocks.row, error: mocks.error }),
        upsert: mocks.upsert,
      };
      return query;
    },
  },
}));
import {
  getMyMcpPublishingPermissions,
  setMyMcpPublishingPermissions,
} from "./mcp-publishing-permissions.functions";
import {
  getMcpPublishingPermissions,
  requireMcpStandingPublishingPermission,
} from "./mcp-publishing-permissions.server";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.row = null;
  mocks.error = null;
  mocks.context.workspaceSession.workspace.status = "active";
  mocks.upsert.mockImplementation(async (row) => {
    mocks.row = row;
    return { error: null };
  });
});
it("defaults to asking and loads only the authenticated workspace", async () => {
  expect(await getMyMcpPublishingPermissions()).toMatchObject({
    mode: "ask",
    publishWithoutConfirmation: false,
    workspaceId: "workspace",
  });
  expect(mocks.eq).toHaveBeenCalledWith("workspace_id", "workspace");
  await expect(requireMcpStandingPublishingPermission("workspace")).rejects.toThrow(
    "Always allow is not enabled",
  );
});
it("saves the owner's choice and immediately honors revocation", async () => {
  await setMyMcpPublishingPermissions({ data: { mode: "always_allow" } });
  expect(mocks.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      workspace_id: "workspace",
      updated_by: "owner",
      mode: "always_allow",
    }),
    { onConflict: "workspace_id" },
  );
  await expect(requireMcpStandingPublishingPermission("workspace")).resolves.toBeUndefined();
  await setMyMcpPublishingPermissions({ data: { mode: "ask" } });
  await expect(requireMcpStandingPublishingPermission("workspace")).rejects.toThrow(
    "Always allow is not enabled",
  );
});
it("rejects a caller-supplied workspace and disabled workspace before writing", async () => {
  await expect(
    setMyMcpPublishingPermissions({ data: { mode: "always_allow", workspaceId: "victim" } as any }),
  ).rejects.toThrow();
  mocks.context.workspaceSession.workspace.status = "locked";
  await expect(setMyMcpPublishingPermissions({ data: { mode: "always_allow" } })).rejects.toThrow(
    "Activate",
  );
  expect(mocks.upsert).not.toHaveBeenCalled();
});
it("never grants permission when the database cannot verify it", async () => {
  mocks.error = new Error("offline");
  await expect(getMcpPublishingPermissions("workspace")).rejects.toThrow("could not be verified");
  await expect(requireMcpStandingPublishingPermission("workspace")).rejects.toThrow(
    "could not be verified",
  );
});

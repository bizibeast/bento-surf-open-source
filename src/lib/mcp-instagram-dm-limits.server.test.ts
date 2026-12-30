import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: vi.fn() } }));
import {
  createBentoMcpServer,
  createChatGptMcpServer,
  defaultBentoMcpOperations,
} from "./mcp.server";
import { chatGptOperations } from "./mcp.chatgpt.server";
import { instagramDmLimitInputSchema } from "./instagram-dm-limits";

const owner = "00000000-0000-4000-8000-000000000001";
const brand = "00000000-0000-4000-8000-000000000002";
const connectionId = "00000000-0000-4000-8000-000000000003";
const authInfo: AuthInfo = {
  token: "test-token",
  clientId: "test-client",
  scopes: ["openid"],
  extra: { userId: owner },
};

function harness(path: string) {
  const readInstagramDmHourlyLimit = vi.fn(async () => ({
    connectionId,
    hourlyLimit: 20,
    usedThisHour: 20,
    queued: 3,
    nextAttemptAt: "2030-01-01T00:00:00Z",
  }));
  const writeInstagramDmHourlyLimit = vi.fn(async (_userId: string, input: unknown) => ({
    connectionId,
    hourlyLimit: instagramDmLimitInputSchema.parse(input).hourlyLimit,
  }));
  const resolveMcpWorkspaceId = vi.fn(
    async (_authId: string, requestedId?: string) => requestedId || owner,
  );
  const operations = {
    ...defaultBentoMcpOperations,
    readInstagramDmHourlyLimit,
    writeInstagramDmHourlyLimit,
    resolveMcpWorkspaceId,
  };
  const handler = createMcpHandler(() =>
    path === "/mcp"
      ? createBentoMcpServer(authInfo, "https://mcp.bento.surf", operations)
      : createChatGptMcpServer(authInfo, "https://mcp.bento.surf", chatGptOperations(operations)),
  );
  const rpc = async (method: string, params: unknown) => {
    const response = await handler.fetch(
      new Request(`https://mcp.bento.surf${path}`, {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          "mcp-protocol-version": "2025-11-25",
          authorization: `Bearer ${authInfo.token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
      { authInfo },
    );
    const body = await response.text();
    return JSON.parse(
      response.headers.get("content-type")?.includes("text/event-stream")
        ? body
            .split("\n")
            .find((line) => line.startsWith("data: "))!
            .slice(6)
        : body,
    );
  };
  return { rpc, readInstagramDmHourlyLimit, writeInstagramDmHourlyLimit, resolveMcpWorkspaceId };
}

describe.each(["/mcp", "/chatgpt/mcp"])("Instagram hourly limit on %s", (path) => {
  it("advertises bounded strict schemas and accurate read/write annotations", async () => {
    const { rpc } = harness(path);
    const { result } = await rpc("tools/list", {});
    const get = result.tools.find(
      (tool: { name: string }) => tool.name === "get_instagram_dm_hourly_limit",
    );
    const set = result.tools.find(
      (tool: { name: string }) => tool.name === "set_instagram_dm_hourly_limit",
    );
    expect(get.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(set.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(set.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["connectionId", "hourlyLimit"],
      properties: { hourlyLimit: { type: "integer", minimum: 2, maximum: 250 } },
    });
    expect(get.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["connectionId"],
    });
  });

  it.each([undefined, brand])(
    "resolves workspace %s before reading or updating the account",
    async (workspaceId) => {
      const h = harness(path);
      const read = await h.rpc("tools/call", {
        name: "get_instagram_dm_hourly_limit",
        arguments: { connectionId, workspaceId },
      });
      expect(read.result.isError).not.toBe(true);
      expect(read.result.structuredContent).toMatchObject({
        workspaceId: workspaceId || owner,
        connectionId,
        hourlyLimit: 20,
        usedThisHour: 20,
        queued: 3,
      });
      expect(JSON.parse(read.result.content[1].text)).toEqual(read.result.structuredContent);
      const write = await h.rpc("tools/call", {
        name: "set_instagram_dm_hourly_limit",
        arguments: { connectionId, workspaceId, hourlyLimit: 35 },
      });
      expect(write.result.isError).not.toBe(true);
      expect(write.result.structuredContent).toEqual({
        workspaceId: workspaceId || owner,
        connectionId,
        hourlyLimit: 35,
      });
      expect(h.resolveMcpWorkspaceId).toHaveBeenCalledWith(owner, workspaceId);
      expect(h.readInstagramDmHourlyLimit).toHaveBeenCalledWith(workspaceId || owner, {
        connectionId,
      });
      expect(h.writeInstagramDmHourlyLimit).toHaveBeenCalledWith(workspaceId || owner, {
        connectionId,
        hourlyLimit: 35,
      });
    },
  );

  it.each(["get", "set"])(
    "blocks %s on a denied workspace without invoking the service",
    async (verb) => {
      const h = harness(path);
      h.resolveMcpWorkspaceId.mockRejectedValue(new Error("Workspace is unavailable."));
      const response = await h.rpc("tools/call", {
        name: `${verb}_instagram_dm_hourly_limit`,
        arguments: {
          connectionId,
          workspaceId: brand,
          ...(verb === "set" ? { hourlyLimit: 20 } : {}),
        },
      });
      expect(response.result.isError).toBe(true);
      expect(h.readInstagramDmHourlyLimit).not.toHaveBeenCalled();
      expect(h.writeInstagramDmHourlyLimit).not.toHaveBeenCalled();
    },
  );

  it.each([
    { connectionId, hourlyLimit: 1 },
    { connectionId, hourlyLimit: 251 },
    { connectionId, hourlyLimit: 20.5 },
    { connectionId, hourlyLimit: "20" },
    { connectionId: "bad-id", hourlyLimit: 20 },
    { connectionId, hourlyLimit: 20, userId: brand },
    { connectionId, hourlyLimit: 20, workspaceId: "bad-id" },
  ])("rejects invalid input before resolving a workspace: %j", async (input) => {
    const h = harness(path);
    const response = await h.rpc("tools/call", {
      name: "set_instagram_dm_hourly_limit",
      arguments: input,
    });
    expect(Boolean(response.error || response.result?.isError)).toBe(true);
    expect(h.resolveMcpWorkspaceId).not.toHaveBeenCalled();
    expect(h.writeInstagramDmHourlyLimit).not.toHaveBeenCalled();
  });
});

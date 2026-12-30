import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerCreatorContextTools } from "./mcp-creator-context.server";
import type { CreatorMcpContext } from "./mcp.creator-ops.server";
import type { readWorkspaceData } from "./mcp-workspace-data.server";
const owner = "11111111-1111-4111-8111-111111111111";
const brand = "22222222-2222-4222-8222-222222222222";
function setup() {
  const registry = new Map<
    string,
    { parse: (input: unknown) => unknown; call: (input: unknown) => Promise<unknown> }
  >();
  const server = {
    registerTool: (
      name: string,
      config: { inputSchema: { parse: (input: unknown) => unknown } },
      call: (input: unknown) => Promise<unknown>,
    ) => {
      registry.set(name, { parse: (input) => config.inputSchema.parse(input), call });
    },
  } as unknown as Pick<McpServer, "registerTool">;
  const read = vi
    .fn()
    .mockResolvedValue({ items: [{ id: brand, content: "Full voice" }], nextCursor: brand });
  const resolve = vi.fn(async (workspaceId?: string) => workspaceId ?? owner);
  registerCreatorContextTools(
    server,
    () => ({ userId: owner }) as CreatorMcpContext,
    resolve,
    read as typeof readWorkspaceData,
  );
  return {
    read,
    resolve,
    invoke: (name: string, input: unknown) => {
      const tool = registry.get(name)!;
      return tool.call(tool.parse(input));
    },
  };
}
describe("shared ChatGPT and Claude evidence tools", () => {
  it.each([
    ["read_brain_documents", { source: "brain_sources", id: brand }, "brain_sources"],
    [
      "list_social_performance",
      { collection: "social_posts", cursor: brand, range: "7d" },
      "social_posts",
    ],
  ])(
    "scopes %s to the authorized brand and preserves detail/pagination",
    async (name, args, collection) => {
      const { read, resolve, invoke } = setup();
      await expect(invoke(name, { ...args, workspaceId: brand })).resolves.toMatchObject({
        structuredContent: { workspaceId: brand, nextCursor: brand },
      });
      expect(resolve).toHaveBeenCalledWith(brand);
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({ userId: brand }),
        expect.objectContaining({ collection, workspaceId: brand, limit: 10 }),
      );
    },
  );
  it("rejects another workspace before reading stored data", async () => {
    const { read, resolve, invoke } = setup();
    resolve.mockRejectedValueOnce(new Error("Workspace unavailable"));
    await expect(invoke("read_brain_documents", { workspaceId: brand })).rejects.toThrow(
      "Workspace unavailable",
    );
    expect(read).not.toHaveBeenCalled();
  });
  it("bounds pages and rejects unrelated collections and caller-selected identities", () => {
    const { invoke, read } = setup();
    for (const input of [
      { limit: 26 },
      { collection: "routines" },
      { userId: brand },
      { refresh: true },
    ]) {
      expect(() => invoke("list_social_performance", input)).toThrow();
    }
    expect(read).not.toHaveBeenCalled();
  });
});

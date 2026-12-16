import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
import { creativeMcpOperations, registerCreativeStudioTools } from "./mcp.creative-ops.server";
import { CREATIVE_TEMPLATES, creativeTemplate, type CreativeProject } from "./creative-studio";
const workspace = "89e584ed-4ac4-4ee6-8af9-37ae8e8a505b",
  foreign = "692b3558-53d4-49bd-bef7-bd4cc95fd240",
  id = "9454b911-bc04-4988-a7cb-dd2bb91e1fb3";
const project: CreativeProject = {
  id,
  title: "A story",
  revision: 1,
  document: creativeTemplate("carousel-story"),
  templateId: "carousel-story",
  outputs: [],
  outputRevision: null,
  createdAt: "now",
  updatedAt: "now",
};
const ops = {
  ...creativeMcpOperations,
  getCreativeWorkspaceForUser: vi.fn().mockResolvedValue({
    workspaceId: workspace,
    projects: [project],
    styles: [],
    templates: CREATIVE_TEMPLATES,
  }),
  getCreativeProjectForUser: vi.fn().mockResolvedValue(project),
  saveCreativeProjectForUser: vi.fn().mockResolvedValue(project),
  saveCreativeIdeaForUser: vi
    .fn()
    .mockResolvedValue({ id, title: "Plan", updatedAt: "2026-12-10T12:00:01Z" }),
};
const resolve = vi.fn(async (id?: string) => {
  if (id && id !== workspace) throw Error("Workspace access denied");
  return workspace;
});
const handler = createMcpHandler(() => {
  const server = new McpServer({ name: "creative-test", version: "1.0.0" });
  registerCreativeStudioTools(server, resolve, "https://app.bento.surf", ops);
  return server;
});
async function call(name: string, args: unknown) {
  const res = await handler.fetch(
    new Request("https://app.bento.surf/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  const text = await res.text();
  const data = text.includes("data:")
    ? JSON.parse(
        text
          .split("\n")
          .find((line) => line.startsWith("data:"))!
          .slice(5),
      )
    : JSON.parse(text);
  return data.result;
}
beforeEach(() => vi.clearAllMocks());
describe("Claude creative MCP calls", () => {
  it("lets a connected agent update planner stages and research using the exact shared version", async () => {
    const result = await call("save_creative_idea", {
      workspaceId: workspace,
      id,
      expectedUpdatedAt: "2026-12-10T12:00:00Z",
      title: "Plan",
      content: "Notes",
      planner: {
        stage: "editing",
        plannedDate: "2026-12-12",
        format: "carousel",
        research: { notes: "Source notes" },
      },
    });
    expect(result.isError).not.toBe(true);
    expect(ops.saveCreativeIdeaForUser).toHaveBeenCalledWith(
      workspace,
      expect.objectContaining({
        id,
        expectedUpdatedAt: "2026-12-10T12:00:00Z",
        planner: expect.objectContaining({
          stage: "editing",
          research: expect.objectContaining({ notes: "Source notes" }),
        }),
      }),
    );
    const denied = await call("save_creative_idea", {
      workspaceId: foreign,
      title: "Plan",
      content: "Notes",
    });
    expect(denied.isError).toBe(true);
    expect(ops.saveCreativeIdeaForUser).toHaveBeenCalledTimes(1);
  });
  it("serves skills, full schema, templates and executable renderer without hosted inference", async () => {
    for (const resource of ["skill", "schema", "templates", "renderer"]) {
      const result = await call("get_creative_workflow", { resource });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toBeTruthy();
    }
    expect(resolve).not.toHaveBeenCalled();
  });
  it("returns a shared GUI project link in the resolved workspace", async () => {
    const result = await call("get_creative_studio", { workspaceId: workspace });
    expect(result.structuredContent.projects[0].url).toBe(
      `https://app.bento.surf/content?tab=studio&creativeProject=${id}`,
    );
    expect(ops.getCreativeWorkspaceForUser).toHaveBeenCalledWith(workspace);
  });
  it("resolves membership before loading another requested workspace", async () => {
    const result = await call("get_creative_project", { workspaceId: foreign, projectId: id });
    expect(result.isError).toBe(true);
    expect(ops.getCreativeProjectForUser).not.toHaveBeenCalled();
  });
  it("validates documents and passes only trusted workspace scope to the shared saver", async () => {
    const data = {
      workspaceId: workspace,
      id,
      expectedRevision: 1,
      title: "A story",
      templateId: "carousel-story",
      document: project.document,
    };
    const result = await call("save_creative_project", data);
    expect(result.isError).not.toBe(true);
    expect(ops.saveCreativeProjectForUser).toHaveBeenCalledWith(workspace, {
      id,
      expectedRevision: 1,
      title: "A story",
      templateId: "carousel-story",
      document: project.document,
    });
    const invalid = await call("save_creative_project", {
      ...data,
      document: { ...project.document, command: "arbitrary" },
    });
    expect(invalid.isError).toBe(true);
    expect(ops.saveCreativeProjectForUser).toHaveBeenCalledOnce();
  });
});

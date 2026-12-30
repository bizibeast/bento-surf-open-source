import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  CREATIVE_TEMPLATES,
  creativeDocumentSchema,
  creativeSaveSchema,
  creativeStyleSchema,
  creativeTemplate,
} from "./creative-studio";
import {
  creativeIdeaSchema,
  getCreativePlannerForUser,
  saveCreativeIdeaForUser,
  attachCreativeOutputs,
  creativeRenderManifest,
  creativeStyleSaveSchema,
  deleteCreativeProjectForUser,
  getCreativeProjectForUser,
  getCreativeWorkspaceForUser,
  saveCreativeProjectForUser,
  saveCreativeStyleForUser,
} from "./creative-studio.server";
import { enforceRequestRateLimit } from "./request-security.server";
import creativeSkill from "../../skills/creative-studio/SKILL.md?raw";
import creativeRenderer from "../../skills/creative-studio/render.py?raw";
import bentoReference from "../../skills/bento/references/tools.md?raw";

export const CREATIVE_SKILL_URI = "skill://bento/creative-studio/SKILL.md";
export const CREATIVE_RENDERER_URI = "skill://bento/creative-studio/render.py";
export const CREATIVE_RESOURCES = [
  {
    uri: CREATIVE_SKILL_URI,
    name: "bento-creative-studio",
    mimeType: "text/markdown",
    text: creativeSkill,
  },
  {
    uri: CREATIVE_RENDERER_URI,
    name: "bento-video-renderer",
    mimeType: "text/x-python",
    text: creativeRenderer,
  },
];
const workspace = { workspaceId: z.string().uuid().optional() };
const ref = { projectId: z.string().uuid(), revision: z.number().int().positive() };
const result = (message: string, data: unknown) => ({
  content: [
    { type: "text" as const, text: message },
    { type: "text" as const, text: JSON.stringify(data) },
  ],
  structuredContent: data,
});
export const creativeMcpOperations = {
  getCreativePlannerForUser,
  saveCreativeIdeaForUser,
  getCreativeWorkspaceForUser,
  getCreativeProjectForUser,
  saveCreativeProjectForUser,
  saveCreativeStyleForUser,
  creativeRenderManifest,
  attachCreativeOutputs,
  deleteCreativeProjectForUser,
  renderCreativeImages: async (userId: string, id: string, revision: number) =>
    (await import("./creative-images.server")).renderCreativeImages(userId, id, revision),
};
export function registerCreativeStudioTools(
  server: Pick<McpServer, "registerTool">,
  resolveWorkspace: (id?: string) => Promise<string>,
  origin: string,
  ops = creativeMcpOperations,
) {
  const path = (id: string) => new URL(`/content?tab=studio&creativeProject=${id}`, origin).href;
  server.registerTool(
    "get_creative_workflow",
    {
      title: "Get a Bento creative skill or template",
      description:
        "Returns the creative workflow, validated project/style JSON schemas, template documents, or the local FFmpeg video renderer, without hosted inference.",
      inputSchema: z
        .object({ resource: z.enum(["skill", "schema", "templates", "renderer"]) })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    async ({ resource }) => {
      const data =
        resource === "skill"
          ? { uri: CREATIVE_SKILL_URI, text: creativeSkill }
          : resource === "renderer"
            ? { uri: CREATIVE_RENDERER_URI, text: creativeRenderer }
            : resource === "templates"
              ? {
                  templates: CREATIVE_TEMPLATES.map((t) => ({
                    ...t,
                    document: creativeTemplate(t.id),
                  })),
                }
              : {
                  document: z.toJSONSchema(creativeDocumentSchema, { unrepresentable: "any" }),
                  style: z.toJSONSchema(creativeStyleSchema, { unrepresentable: "any" }),
                };
      return result("Bento creative workflow loaded.", data);
    },
  );
  server.registerTool(
    "get_bento_tool_guide",
    {
      title: "Get the complete Bento tool guide",
      description:
        "Returns a reference of available capabilities for pages, store, calendar, community, publishing, analytics, Brain, Media, and workflows.",
      inputSchema: z.object({}).strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    async () =>
      result("Bento tool reference.", { text: bentoReference, creativeSkill: CREATIVE_SKILL_URI }),
  );
  server.registerTool(
    "get_creative_studio",
    {
      title: "Read creative projects, styles and templates",
      description:
        "Lists up to 100 recent project summaries and 20 saved styles in the selected workspace without hosted inference.",
      inputSchema: z.object(workspace).strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    async ({ workspaceId }) => {
      const workspace = await resolveWorkspace(workspaceId),
        data = await ops.getCreativeWorkspaceForUser(workspace);
      return result("Creative studio loaded.", {
        workspaceId: workspace,
        projects: data.projects.map((p) => ({
          id: p.id,
          title: p.title,
          kind: p.document.kind,
          revision: p.revision,
          updatedAt: p.updatedAt,
          url: path(p.id),
        })),
        styles: data.styles,
        templates: data.templates,
      });
    },
  );
  server.registerTool(
    "get_creative_project",
    {
      title: "Read an editable creative project",
      description: "Loads the current project document, revision, and actual export files.",
      inputSchema: z.object({ ...workspace, projectId: z.string().uuid() }).strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    async ({ workspaceId, projectId }) =>
      result("Creative project loaded.", {
        project: await ops.getCreativeProjectForUser(
          await resolveWorkspace(workspaceId),
          projectId,
        ),
        url: path(projectId),
      }),
  );
  server.registerTool(
    "save_creative_project",
    {
      title: "Save an editable carousel, thumbnail or video",
      description:
        "Saves a schema-valid project shared with the visual GUI. New projects take revision 0 and a fresh UUID; updates require the current revision. Validates owned media and saves an editable document.",
      inputSchema: creativeSaveSchema.extend(workspace),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async ({ workspaceId, ...data }) =>
      result("Project saved for visual review.", {
        project: await ops.saveCreativeProjectForUser(await resolveWorkspace(workspaceId), data),
        url: path(data.id),
      }),
  );
  server.registerTool(
    "save_creative_style",
    {
      title: "Save a reusable visual style",
      description:
        "Saves colors, type, composition, pacing and owned reference keys without hosted inference. New styles take revision 0 and a fresh UUID; updates require the current revision.",
      inputSchema: creativeStyleSaveSchema.extend(workspace),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async ({ workspaceId, ...data }) =>
      result("Visual style saved.", {
        style: await ops.saveCreativeStyleForUser(await resolveWorkspace(workspaceId), data),
      }),
  );
  server.registerTool(
    "get_creative_render_manifest",
    {
      title: "Get source media and a render manifest",
      description:
        "Returns the saved document and verified owned media for rendering with a local renderer or the visual editor.",
      inputSchema: z.object({ ...workspace, projectId: z.string().uuid() }).strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    async ({ workspaceId, projectId }) =>
      result(
        "Render manifest ready.",
        await ops.creativeRenderManifest(await resolveWorkspace(workspaceId), projectId),
      ),
  );
  server.registerTool(
    "render_creative_images",
    {
      title: "Render carousel or thumbnail PNG files",
      description:
        "Render the exact saved revision into actual PNG files and attach them to the project. Uses deterministic templates, not paid AI. Checks workspace ownership and storage allowance.",
      inputSchema: z.object({ ...workspace, ...ref }).strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async ({ workspaceId, projectId, revision }) => {
      const userId = await resolveWorkspace(workspaceId);
      await enforceRequestRateLimit("EXPENSIVE_API_RATE_LIMITER", "creative-image-export", userId);
      return result("Creative image files exported.", {
        project: await ops.renderCreativeImages(userId, projectId, revision),
        url: path(projectId),
      });
    },
  );
  server.registerTool(
    "attach_creative_outputs",
    {
      title: "Attach completed creative exports",
      description:
        "Attach completed upload keys after rendering and inspecting the files. Exact project revision and output count are required. Does not accept arbitrary remote URLs, cross-workspace files, or stale revisions.",
      inputSchema: z
        .object({ ...workspace, ...ref, keys: z.array(z.string().max(500)).min(1).max(10) })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async ({ workspaceId, projectId, revision, keys }) =>
      result("Export files attached.", {
        project: await ops.attachCreativeOutputs(
          await resolveWorkspace(workspaceId),
          projectId,
          revision,
          keys,
        ),
        url: path(projectId),
      }),
  );
  server.registerTool(
    "get_creative_planner",
    {
      title: "Read content planner and research",
      description:
        "Returns up to 200 confirmed ideas with production stage, planned date, format, priority, platforms, content pillar, hooks and research. Includes updatedAt for safe edits. No hosted inference is invoked. Publishing state is tracked separately.",
      inputSchema: z.object(workspace).strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    async ({ workspaceId }) =>
      result(
        "Content ideas loaded.",
        await ops.getCreativePlannerForUser(await resolveWorkspace(workspaceId)),
      ),
  );
  server.registerTool(
    "save_creative_idea",
    {
      title: "Save or update a content plan",
      description:
        "Creates or updates a planner idea, its production stage, planned date, format, priority, platforms, pillar, hook and research notebook. Updates accept a complete planner object, the idea ID and its current updatedAt value as expectedUpdatedAt. Planning changes have no publishing or scheduling effect.",
      inputSchema: creativeIdeaSchema.extend(workspace),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async ({ workspaceId, ...data }) =>
      result(
        "Content idea saved.",
        await ops.saveCreativeIdeaForUser(await resolveWorkspace(workspaceId), data),
      ),
  );
  server.registerTool(
    "delete_creative_project",
    {
      title: "Delete a creative project",
      description:
        "Delete a project only when the creator requests it. Requires the exact current revision. Original media is retained.",
      inputSchema: z.object({ ...workspace, ...ref }).strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    async ({ workspaceId, projectId, revision }) =>
      result(
        "Creative project deleted.",
        await ops.deleteCreativeProjectForUser(
          await resolveWorkspace(workspaceId),
          projectId,
          revision,
        ),
      ),
  );
}

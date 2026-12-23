import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod-v4";
import {
  instagramDmLimitInputSchema,
  instagramDmLimitReadInputSchema,
} from "./instagram-dm-limits";
import type {
  readInstagramDmHourlyLimit,
  writeInstagramDmHourlyLimit,
} from "./instagram-dm-limit-settings.server";

export type InstagramDmLimitOperations = {
  readInstagramDmHourlyLimit: typeof readInstagramDmHourlyLimit;
  writeInstagramDmHourlyLimit: typeof writeInstagramDmHourlyLimit;
};

function result(message: string, data: Record<string, unknown>) {
  return {
    content: [
      { type: "text" as const, text: message },
      { type: "text" as const, text: JSON.stringify(data) },
    ],
    structuredContent: data,
  };
}

export function registerInstagramDmLimitTools(
  server: Pick<McpServer, "registerTool">,
  resolveWorkspaceId: (workspaceId?: string) => Promise<string>,
  operations: InstagramDmLimitOperations,
) {
  server.registerTool(
    "get_instagram_dm_hourly_limit",
    {
      title: "Get Instagram Auto-DM hourly limit",
      description:
        "Read an Instagram account's hourly cap, usage, queued messages and next attempt time. The connectionId identifies an owned Instagram account; optional workspaceId selects its workspace. Counts every automated outgoing message, including public replies, across all existing and future automations on that account.",
      inputSchema: instagramDmLimitReadInputSchema
        .extend({ workspaceId: z.uuid().optional() })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ workspaceId, ...input }) => {
      const selectedId = await resolveWorkspaceId(workspaceId);
      return result("Loaded Instagram Auto-DM hourly limit.", {
        workspaceId: selectedId,
        ...(await operations.readInstagramDmHourlyLimit(selectedId, input)),
      });
    },
  );
  server.registerTool(
    "set_instagram_dm_hourly_limit",
    {
      title: "Set Instagram Auto-DM hourly limit",
      description:
        "Set an Instagram account's rolling hourly cap to an integer from 2 to 250 (default 20). Applies to all its existing and future automations, including public replies. Excess messages queue until capacity opens within their permitted delivery window. Raising the cap can release queued messages on the next worker run. The connectionId identifies an owned Instagram account; optional workspaceId selects its workspace. This is a Bento control, not a Meta-approved safe quota.",
      inputSchema: instagramDmLimitInputSchema
        .extend({ workspaceId: z.uuid().optional() })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ workspaceId, ...input }) => {
      const selectedId = await resolveWorkspaceId(workspaceId);
      return result("Saved Instagram Auto-DM hourly limit for all automations on this account.", {
        workspaceId: selectedId,
        ...(await operations.writeInstagramDmHourlyLimit(selectedId, input)),
      });
    },
  );
}

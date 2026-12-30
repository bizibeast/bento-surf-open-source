import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getMcpPublishingPermissions } from "./mcp-publishing-permissions.server";

export const getMyMcpPublishingPermissions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => getMcpPublishingPermissions(context.userId));

export const setMyMcpPublishingPermissions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({ mode: z.enum(["ask", "always_allow"]) })
      .strict()
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    // Middleware verifies an active owner membership in the selected workspace.
    // No workspace ID or owner ID is accepted from the request body.
    if (context.workspaceSession.workspace.status !== "active")
      throw new Error("Activate this workspace before changing agent permissions.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabaseAdmin as any).from("mcp_publishing_permissions").upsert(
      {
        workspace_id: context.userId,
        mode: data.mode,
        updated_by: context.authUserId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id" },
    );
    if (error) throw new Error("Agent publishing permission could not be saved.");
    return getMcpPublishingPermissions(context.userId);
  });

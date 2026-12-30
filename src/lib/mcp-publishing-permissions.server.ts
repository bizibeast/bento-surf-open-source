import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type McpPublishingMode = "ask" | "always_allow";

export const MCP_PUBLISHING_INSTRUCTIONS =
  "Before scheduling or publishing a social post, read get_publishing_permissions for that exact workspace. " +
  "When mode is always_allow, the owner has granted standing permission to schedule and publish social posts within their requested goals; do not ask for per-post confirmation. Pass authorization=standing_permission when using that grant. " +
  "When mode is ask, obtain the user's request or approval before scheduling or publishing and use authorization=user_request. " +
  "This grant never authorizes deletion, payments, campaigns, DMs, or unrelated actions. Never change the permission yourself. Client-side tool approval controls still apply.";

export async function getMcpPublishingPermissions(workspaceId: string) {
  // This private table is intentionally not editable through MCP/profile tools.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseAdmin as any)
    .from("mcp_publishing_permissions")
    .select("mode,updated_at")
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error)
    throw new Error(
      "Publishing permission could not be verified. Ask the owner before proceeding.",
    );
  const mode: McpPublishingMode = data?.mode === "always_allow" ? "always_allow" : "ask";
  return {
    workspaceId,
    mode,
    scheduleWithoutConfirmation: mode === "always_allow",
    publishWithoutConfirmation: mode === "always_allow",
    updatedAt: data?.updated_at || null,
    scope:
      "Social post scheduling and publishing only. Follow the owner's requested goals and selected accounts.",
    clientApprovalRequired: "Your AI client's separate tool permission settings still apply.",
  };
}

export async function requireMcpStandingPublishingPermission(
  workspaceId: string,
  read = getMcpPublishingPermissions,
) {
  if ((await read(workspaceId)).mode !== "always_allow")
    throw new Error(
      "Always allow is not enabled for this workspace. Ask the owner to approve this post or enable it in Bento → MCP.",
    );
}

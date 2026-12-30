export function creativeClaudePrompt(prompt: string, workspaceId?: string) {
  return `Use my Bento MCP connection. Read get_creative_workflow with resource "skill", then get_creative_studio and get_creative_planner${workspaceId ? ` with workspaceId "${workspaceId}"` : " in my selected workspace"}. Use my saved styles and available content. ${prompt} Save projects or ideas for review. Do not publish or schedule.`;
}

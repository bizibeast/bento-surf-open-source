// Keep a document's requests attached to the workspace it actually displays.
// Cookies are shared across tabs; this selection deliberately is not.
let selection: { authUserId: string; workspaceId: string } | null = null;

export function rememberBrowserWorkspace(authUserId: string, workspaceId: string) {
  if (typeof window === "undefined") return;
  selection = { authUserId, workspaceId };
}

export function browserWorkspaceId(authUserId: string | undefined) {
  if (typeof window === "undefined") return undefined;
  return selection?.authUserId === authUserId ? selection?.workspaceId : undefined;
}

export function clearBrowserWorkspace() {
  selection = null;
}

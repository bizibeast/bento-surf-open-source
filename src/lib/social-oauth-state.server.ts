import { setCookie } from "@tanstack/react-start/server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  resolveWorkspace,
  signWorkspaceCookie,
  WORKSPACE_COOKIE,
  workspaceCookieSigningKey,
} from "./workspace-session.server";

/** Authorize the workspace that started OAuth, independently of other tabs' cookies. */
export async function consumeSocialOAuthState(
  authUserId: string,
  stateId: string,
  provider: string,
) {
  const invalid = () =>
    new Error("This connection link expired or is unavailable. Please start again.");
  const { data: pending, error } = await supabaseAdmin
    .from("social_oauth_states")
    .select("*")
    .eq("id", stateId)
    .eq("provider", provider)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !pending) throw invalid();
  const session = await resolveWorkspace(authUserId, pending.user_id);
  if (session.workspaceId !== pending.user_id) throw invalid();

  // Consume only after checking ownership, and atomically reject concurrent callbacks.
  const { data: consumed, error: consumeError } = await supabaseAdmin
    .from("social_oauth_states")
    .delete()
    .eq("id", stateId)
    .eq("provider", provider)
    .eq("user_id", session.workspaceId)
    .gt("expires_at", new Date().toISOString())
    .select("*")
    .maybeSingle();
  if (consumeError || !consumed) throw invalid();
  return {
    ...consumed,
    metadata:
      consumed.metadata &&
      typeof consumed.metadata === "object" &&
      !Array.isArray(consumed.metadata)
        ? consumed.metadata
        : {},
  };
}

export async function selectConnectedWorkspace(workspaceId: string) {
  const signed = await signWorkspaceCookie(workspaceId, workspaceCookieSigningKey());
  setCookie(WORKSPACE_COOKIE, signed, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 24 * 60 * 60,
  });
}

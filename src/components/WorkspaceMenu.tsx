import { toast } from "sonner";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTheme } from "next-themes";
import { Check, ChevronDown, CreditCard, LogOut, Moon, Plus, Settings, Sun } from "lucide-react";
import { DecodedImage } from "@/components/DecodedImage";
import { AddWorkspaceDialog } from "@/components/AddWorkspaceDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import { safeMediaUrl } from "@/lib/safe-url";
import type { WorkspaceSession, WorkspaceSummary } from "@/lib/workspace-session.server";
import { switchWorkspace, updateAccountPreference } from "@/lib/workspace.functions";

function WorkspaceAvatar({ workspace }: { workspace: WorkspaceSummary }) {
  const avatarUrl = safeMediaUrl(workspace.avatarUrl);
  return (
    <span className="flex aspect-square size-8 min-h-8 min-w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent font-ui-display text-sm text-foreground">
      {avatarUrl ? (
        <DecodedImage
          src={avatarUrl}
          alt=""
          width={32}
          height={32}
          className="block size-full object-cover"
        />
      ) : (
        workspace.displayName.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

export function WorkspaceMenu({
  session,
  collapsed,
  fallbackProfile,
}: {
  session: WorkspaceSession | null | undefined;
  collapsed: boolean;
  fallbackProfile?: {
    display_name?: string | null;
    username?: string | null;
    avatar_url?: string | null;
  } | null;
}) {
  const queryClient = useQueryClient();
  const { setTheme } = useTheme();
  const [switching, setSwitching] = useState(false);
  const switchInFlight = useRef(false);
  const [addOpen, setAddOpen] = useState(false);
  const workspace =
    session?.workspace ??
    (fallbackProfile
      ? {
          id: "loading",
          displayName:
            fallbackProfile.display_name?.trim() || fallbackProfile.username || "Your profile",
          username: fallbackProfile.username ?? null,
          avatarUrl: fallbackProfile.avatar_url ?? null,
          status: "active" as const,
          plan: "free" as const,
        }
      : null);

  const selectWorkspace = async (workspaceId: string) => {
    if (switchInFlight.current || workspaceId === session?.workspaceId) return;
    switchInFlight.current = true;
    setSwitching(true);
    try {
      await switchWorkspace({ data: { workspaceId } });
      await queryClient.cancelQueries();
      queryClient.clear();
      // A fresh document resets mounted editors and reruns workspace entry checks.
      window.location.reload();
    } catch {
      switchInFlight.current = false;
      setSwitching(false);
      toast.error("Could not switch profiles. Please try again.");
    }
  };

  const toggleTheme = async () => {
    const appTheme = session?.appTheme === "dark" ? "light" : "dark";
    await updateAccountPreference({ data: { appTheme } });
    setTheme(appTheme);
    await queryClient.invalidateQueries({ queryKey: ["workspace-session"] });
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    window.location.assign("/");
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Open workspace menu"
            disabled={switching}
            className={`mt-2 flex min-h-11 w-full shrink-0 items-center gap-2 rounded-lg border border-border bg-card p-1.5 pr-3 text-left hover:bg-accent ${
              collapsed ? "lg:justify-center lg:p-1" : ""
            }`}
          >
            {workspace ? (
              <WorkspaceAvatar workspace={workspace} />
            ) : (
              <span className="aspect-square size-8 min-h-8 min-w-8 shrink-0 rounded-full bg-accent" />
            )}
            {!collapsed && (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-foreground">
                    {workspace?.displayName ?? "Your profile"}
                  </span>
                  {workspace?.username && (
                    <span className="block truncate text-[10px] text-muted-foreground">
                      @{workspace.username}
                    </span>
                  )}
                </span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-64 rounded-xl p-1.5">
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            Bento profiles
          </DropdownMenuLabel>
          {session?.workspaces.map((candidate) => {
            const current = candidate.id === session.workspaceId;
            return (
              <DropdownMenuItem
                key={candidate.id}
                onSelect={() => void selectWorkspace(candidate.id)}
                className="gap-2 rounded-lg"
              >
                <WorkspaceAvatar workspace={candidate} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">
                    {candidate.displayName}
                  </span>
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {candidate.status === "pending"
                      ? "Resume setup"
                      : candidate.status === "locked"
                        ? "Billing and saved work"
                        : `@${candidate.username ?? "profile"}`}
                  </span>
                </span>
                {current && (
                  <span className="flex items-center gap-1 text-[10px]">
                    <Check className="size-3" />
                    Current
                  </span>
                )}
              </DropdownMenuItem>
            );
          })}
          {!session && <DropdownMenuItem disabled>Loading workspaces…</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => setAddOpen(true)}>
            <Plus /> Add another profile
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void toggleTheme()} disabled={!session}>
            {session?.appTheme === "dark" ? <Sun /> : <Moon />}
            {session?.appTheme === "dark" ? "Turn light mode on" : "Turn dark mode on"}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings" search={{ section: "plan" }}>
              <CreditCard /> Billing
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings">
              <Settings /> Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void signOut()}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AddWorkspaceDialog open={addOpen} onOpenChange={setAddOpen} />
    </>
  );
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { micro } from "@/lib/micro-app-ui";
import {
  getMyMcpPublishingPermissions,
  setMyMcpPublishingPermissions,
} from "@/lib/mcp-publishing-permissions.functions";
import type { McpPublishingMode } from "@/lib/mcp-publishing-permissions.server";

export function McpPublishingPermissions() {
  const client = useQueryClient();
  const [choice, setChoice] = useState<McpPublishingMode | null>(null);
  const query = useQuery({
    queryKey: ["mcp-publishing-permissions"],
    queryFn: () => getMyMcpPublishingPermissions(),
  });
  const save = useMutation({
    mutationFn: (mode: McpPublishingMode) => setMyMcpPublishingPermissions({ data: { mode } }),
    onSuccess: (data) => {
      client.setQueryData(["mcp-publishing-permissions"], data);
      setChoice(null);
      toast.success("Agent publishing permission saved");
    },
    onError: () => toast.error("Permission could not be saved. Try again."),
  });
  const mode = choice ?? query.data?.mode ?? "ask";
  return (
    <section
      aria-labelledby="agent-publishing-title"
      className={`${micro.panel} mx-auto mt-9 max-w-6xl p-5 sm:p-7`}
    >
      <h2 id="agent-publishing-title" className="font-ui-display text-2xl">
        Agent publishing permission
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Choose whether connected agents such as Claude can schedule and publish social posts in this
        workspace without asking each time.
      </p>
      <label className="mt-5 block text-sm font-medium" htmlFor="agent-publishing-mode">
        Scheduling and publishing
      </label>
      <select
        id="agent-publishing-mode"
        className={`${micro.input} mt-2 w-full sm:max-w-md`}
        value={mode}
        disabled={!query.data || save.isPending}
        onChange={(event) => setChoice(event.target.value as McpPublishingMode)}
      >
        <option value="ask">Ask each time</option>
        <option value="always_allow">Always allow scheduling and publishing</option>
      </select>
      <p className="mt-3 text-sm text-muted-foreground">
        Always allow gives your connected agents ongoing permission to post to this workspace’s
        social accounts as part of your requested work. You can switch back at any time; posts
        already scheduled remain scheduled.
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        Claude may also show its own tool permission prompt. Choose its “Always allow” option where
        available. This Bento setting cannot override your AI client’s controls.
      </p>
      {query.isError && (
        <p role="alert" className="mt-3 text-sm text-rose-700">
          Permission could not load.{" "}
          <button type="button" onClick={() => void query.refetch()} className="underline">
            Try again
          </button>
        </p>
      )}
      <button
        type="button"
        className={`${micro.btnPrimary} mt-4`}
        disabled={!query.data || save.isPending || mode === query.data.mode}
        onClick={() => save.mutate(mode)}
      >
        {save.isPending ? "Saving…" : "Save permission"}
      </button>
      {query.data && (
        <p role="status" className="mt-2 text-xs text-muted-foreground">
          Saved: {query.data.mode === "always_allow" ? "Always allow" : "Ask each time"}
        </p>
      )}
    </section>
  );
}

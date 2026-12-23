import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { setInstagramDmHourlyLimit } from "@/lib/instagram-auto-dm.functions";
import { instagramDmHourlyLimitSchema } from "@/lib/instagram-dm-limits";

export function InstagramDmDeliverySettings({
  connectionId,
  status,
}: {
  connectionId: string;
  status: {
    hourlyLimit: number;
    usedThisHour: number;
    queued: number;
    nextAttemptAt: string | null;
  };
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (hourlyLimit: number) =>
      setInstagramDmHourlyLimit({ data: { connectionId, hourlyLimit } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["instagram-auto-dm"] });
      setDraft(null);
      toast.success("Hourly limit saved");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not save the limit"),
  });
  const id = `hourly-limit-${connectionId}`;
  return (
    <form
      className="mt-4 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = instagramDmHourlyLimitSchema.safeParse(Number(draft ?? status.hourlyLimit));
        if (!parsed.success) return toast.error("Choose a whole number from 2 to 250.");
        save.mutate(parsed.data);
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        Maximum automated messages per hour
      </label>
      <div className="mt-2 flex items-center gap-2">
        <input
          id={id}
          type="number"
          min={2}
          max={250}
          step={1}
          required
          value={draft ?? status.hourlyLimit}
          onChange={(event) => setDraft(event.target.value)}
          className="w-24 rounded-lg border border-border bg-background px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={save.isPending || draft === null}
          className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50"
        >
          {save.isPending ? "Saving…" : "Save limit"}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {status.usedThisHour} of {status.hourlyLimit} used in the last 60 minutes · {status.queued}{" "}
        queued
      </p>
      {status.queued > 0 && (
        <p className="mt-1 text-xs" role="status">
          Messages will resume as capacity becomes available.
          {status.nextAttemptAt && (
            <>
              {" "}
              Next check:{" "}
              <time dateTime={status.nextAttemptAt}>
                {new Date(status.nextAttemptAt).toLocaleString()}
              </time>
              .
            </>
          )}
        </p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Shared across this account’s automations. Openings, follow-ups and public replies each
        count. Daily limits and Meta pauses still apply. Queued messages expire when their delivery
        window closes.
      </p>
    </form>
  );
}

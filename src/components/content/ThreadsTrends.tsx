import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { listThreadsTrends } from "@/lib/meta-discover.functions";
import { market } from "@/lib/meta-operation";

export function ThreadsTrends() {
  const [country, setCountry] = useState<"US" | "BR" | "JP" | "TW" | "VN">("US");
  const trends = useMutation({
    mutationFn: () => listThreadsTrends({ data: country }),
    gcTime: 0,
    retry: false,
  });
  return (
    <details className="my-4 border-t pt-3">
      <summary className="cursor-pointer font-medium">Threads trending topics</summary>
      <div className="my-3 flex gap-2">
        <select
          aria-label="Trending market"
          className="rounded border bg-transparent p-2"
          value={country}
          disabled={trends.isPending}
          onChange={(e) => {
            trends.reset();
            setCountry(market.parse(e.target.value));
          }}
        >
          {Object.entries({
            US: "United States",
            BR: "Brazil",
            JP: "Japan",
            TW: "Taiwan",
            VN: "Vietnam",
          }).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="discover-chip"
          disabled={trends.isPending}
          onClick={() => trends.mutate()}
        >
          {trends.isPending ? "Loading…" : "Show trends"}
        </button>
      </div>
      {trends.error && <p role="alert">{trends.error.message}</p>}
      {trends.data?.length === 0 && <p>No trends available.</p>}
      <ol className="divide-y">
        {trends.data?.map((t) => (
          <li key={t.trend_id ?? t.title} className="py-2">
            <strong>{t.title}</strong>
            <p>{t.description}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

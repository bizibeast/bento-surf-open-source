import { useEffect, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { MEDIA_TOOLS_API_PATH, isMediaToolTranscriptResult } from "@/lib/media-tools";
import { TURNSTILE_ACTION, TURNSTILE_SITE_KEY, TURNSTILE_TOKEN_HEADER } from "@/lib/turnstile";

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile unavailable")));
    script.onerror = () => reject(new Error("Turnstile unavailable"));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

// Self-hosted builds leave out the hosted marketing free-tools page, so Discover
// gets this small transcript panel that calls the same media tools endpoint.
function TranscriptPanel({ slug, url }: { slug: string; url: string }) {
  const [rights, setRights] = useState(false);
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const api = useRef<TurnstileApi | null>(null);

  useEffect(() => {
    let active = true;
    loadTurnstile()
      .then((t) => {
        if (!active || !box.current) return;
        api.current = t;
        widget.current = t.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action: TURNSTILE_ACTION,
          appearance: "interaction-only",
          size: "flexible",
          callback: (value: string) => setToken(value),
          "expired-callback": () => setToken(""),
          "error-callback": () => setToken(""),
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (widget.current && api.current) api.current.remove(widget.current);
    };
  }, []);

  async function run() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(MEDIA_TOOLS_API_PATH, {
        method: "POST",
        headers: { "content-type": "application/json", [TURNSTILE_TOKEN_HEADER]: token },
        body: JSON.stringify({ toolSlug: slug, url }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not transcribe this public link. Please try again.";
        throw new Error(message);
      }
      if (!isMediaToolTranscriptResult(payload)) throw new Error("The transcript response was incomplete.");
      setTranscript(payload.transcript);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not transcribe this public link.");
    } finally {
      setLoading(false);
      setToken("");
      if (widget.current && api.current) api.current.reset(widget.current);
    }
  }

  return (
    <div className="space-y-3">
      <input
        readOnly
        value={url}
        aria-label="Public video link"
        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
      />
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-0.5" />
        <span>I own this media, have permission to use it, or it is licensed for my intended use.</span>
      </label>
      <div ref={box} />
      <button
        type="button"
        disabled={!rights || loading}
        onClick={() => void run()}
        className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
      >
        {loading ? "Transcribing…" : "Get transcript"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {transcript !== null && (
        <textarea readOnly value={transcript} aria-label="Transcript" rows={8} className="w-full rounded-lg border border-slate-200 p-2 text-sm" />
      )}
    </div>
  );
}

export function DiscoverTranscript({ platform, url }: { platform: string; url: string }) {
  const [open, setOpen] = useState(false);
  const network = platform.toLowerCase();
  if (!["instagram", "youtube", "tiktok"].includes(network)) return null;
  return (
    <section className="relative z-[2] my-3 min-w-0">
      <button
        type="button"
        className="discover-detail-action"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <FileText />
        <span>{open ? "Close transcript" : "Get transcript"}</span>
      </button>
      {open && (
        <div className="mt-3 rounded-xl bg-white p-3 text-left text-slate-900">
          <TranscriptPanel key={url} slug={network + "-to-transcript"} url={url} />
        </div>
      )}
    </section>
  );
}

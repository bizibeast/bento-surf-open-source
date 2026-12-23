import { useEffect, useState } from "react";
import { readMetaPreview } from "@/lib/meta-post-preview";
import { normalizePublicPostUrl } from "@/lib/public-post-stats";

export function MetaPostPreview({ url, title }: { url: string; title: string }) {
  const [preview, setPreview] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    void readMetaPreview(url, signal)
      .catch(() => null)
      .then((value) => {
        if (!controller.signal.aborted) setPreview(value);
      });
    return () => controller.abort();
  }, [url]);
  if (preview === undefined) return <p role="status">Loading post preview…</p>;
  if (!preview)
    return (
      <p>
        Preview unavailable.{" "}
        <a
          href={normalizePublicPostUrl(url, { keepMetaOwner: true })?.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open original post
        </a>
      </p>
    );
  return (
    <iframe
      title={title}
      src={preview}
      loading="lazy"
      className="min-h-80 w-full border-0"
      allow="encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}

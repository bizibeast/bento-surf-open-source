import { useState } from "react";
import { FileText, ImagePlus, Link2, LoaderCircle, Pin, Send, X } from "lucide-react";
import { getCommunityBranding, type CommunityBrandingProduct } from "@/lib/community-branding";
import { micro } from "@/lib/micro-app-ui";

type Resource = { label: string; url: string };
type Draft = { body: string; pinned: boolean; resources: Resource[] };
const attachmentTypes = [
  { id: "link", label: "Add link", title: "Link", icon: Link2 },
  { id: "document", label: "Add document link", title: "Document", icon: FileText },
  { id: "media", label: "Add media link", title: "Media", icon: ImagePlus },
] as const;

export function CommunityPostComposer({
  product,
  channelName,
  disabled,
  publishing,
  onPublish,
}: {
  product: CommunityBrandingProduct & { title: string };
  channelName?: string;
  disabled: boolean;
  publishing: boolean;
  onPublish: (draft: Draft) => Promise<void>;
}) {
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);
  const [resources, setResources] = useState<Resource[]>([]);
  const [attachment, setAttachment] = useState<(typeof attachmentTypes)[number] | null>(null);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const { avatarUrl } = getCommunityBranding(product);
  const busy = disabled || publishing;
  let validUrl = false;
  try {
    validUrl = new URL(url.trim()).protocol === "https:";
  } catch {
    /* Incomplete URL. */
  }
  const addResource = () => {
    if (busy || !label.trim() || !validUrl || resources.length >= 5) return;
    setResources([...resources, { label: label.trim(), url: url.trim() }]);
    setAttachment(null);
    setLabel("");
    setUrl("");
  };
  const publish = async () => {
    if (busy || !body.trim() || attachment) return;
    try {
      await onPublish({ body, pinned, resources });
      setBody("");
      setPinned(false);
      setResources([]);
    } catch {
      /* The mutation reports the error and keeps the draft for retry. */
    }
  };
  return (
    <section
      aria-label="Create community post"
      className="overflow-hidden rounded-[28px] border border-border bg-card text-card-foreground"
    >
      <div className="px-5 pt-5 sm:px-6">
        <div className="flex items-center gap-3">
          <div
            className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-muted font-semibold"
            aria-hidden="true"
          >
            {avatarUrl && avatarUrl !== failedAvatar ? (
              <img
                src={avatarUrl}
                alt=""
                className="size-full object-cover"
                onError={() => setFailedAvatar(avatarUrl)}
              />
            ) : (
              Array.from(product.title.trim())[0]?.toUpperCase() || "C"
            )}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{product.title}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Post to {channelName || "the selected channel"}
            </p>
          </div>
          {pinned && (
            <span className="ml-auto inline-flex items-center gap-1 text-xs text-primary">
              <Pin className="size-3" /> Pinned
            </span>
          )}
        </div>
        <textarea
          aria-label="Post text"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          disabled={busy}
          placeholder="Share an update, resource, prompt, or announcement…"
          maxLength={10_000}
          className="mt-4 min-h-36 w-full resize-y border-0 bg-transparent py-2 text-base leading-7 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
        />
        {resources.length > 0 && (
          <div className="mb-4 grid gap-2">
            {resources.map((resource, index) => (
              <div
                key={`${index}:${resource.url}`}
                className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-muted/40 px-3 py-2"
              >
                <Link2 className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{resource.label}</p>
                  <p className="truncate text-xs text-muted-foreground">{resource.url}</p>
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${resource.label}`}
                  disabled={busy}
                  onClick={() => setResources(resources.filter((_, i) => i !== index))}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-muted"
                >
                  <X className="size-4" />
                </button>
              </div>
            ))}
          </div>
        )}
        {attachment && (
          <div className="mb-4 rounded-2xl border border-border bg-muted/30 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">{attachment.title} link</span>
              <button
                type="button"
                aria-label="Cancel attachment"
                disabled={busy}
                onClick={() => {
                  setAttachment(null);
                  setLabel("");
                  setUrl("");
                }}
                className="inline-flex size-8 items-center justify-center rounded-full hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr]">
              <input
                autoFocus
                aria-label="Attachment label"
                placeholder={`${attachment.title} title`}
                maxLength={80}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                disabled={busy}
                className="min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-sm"
              />
              <input
                aria-label="Attachment URL"
                type="url"
                placeholder="https://…"
                maxLength={2000}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                disabled={busy}
                className="min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-sm"
              />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Paste a secure link your members can open.
              </p>
              <button
                type="button"
                disabled={busy || !label.trim() || !validUrl}
                onClick={addResource}
                className={micro.btnSoft}
              >
                Add
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 sm:px-5">
        <div className="flex items-center gap-1" role="group" aria-label="Post attachments">
          {attachmentTypes.map((type) => (
            <button
              key={type.id}
              type="button"
              aria-label={type.label}
              title={type.label}
              aria-pressed={attachment?.id === type.id}
              disabled={busy || resources.length >= 5}
              onClick={() => setAttachment(type)}
              className={`inline-flex size-10 items-center justify-center rounded-xl transition-colors hover:bg-muted disabled:opacity-40 ${attachment?.id === type.id ? "bg-muted text-primary" : "text-muted-foreground"}`}
            >
              <type.icon className="size-5" />
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-border" />
          <button
            type="button"
            aria-label="Pin this update to the top"
            title="Pin this update to the top"
            aria-pressed={pinned}
            disabled={busy}
            onClick={() => setPinned(!pinned)}
            className={`inline-flex size-10 items-center justify-center rounded-xl hover:bg-muted disabled:opacity-40 ${pinned ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}
          >
            <Pin className="size-5" />
          </button>
        </div>
        <button
          type="button"
          aria-label="Publish update"
          onClick={() => void publish()}
          disabled={busy || !body.trim() || !!attachment}
          className={`${micro.btnPrimary} ml-auto`}
        >
          {publishing ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <Send className="size-4" />
          )}{" "}
          Publish
        </button>
      </div>
    </section>
  );
}

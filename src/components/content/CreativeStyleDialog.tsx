import { useEffect, useState } from "react";
import { Check, ImagePlus, Palette, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DEFAULT_CREATIVE_STYLE,
  type CreativeSavedStyle,
  type CreativeStyle,
} from "@/lib/creative-studio";
import { analyzeCreativeStyle, saveCreativeStyle } from "@/lib/creative-studio.functions";
import { imageReferenceFrame } from "@/lib/creative-media";
import { uploadFileResult } from "@/lib/upload";
import type { CreativeFrame } from "@/lib/creative-claude.server";
export function CreativeStyleDialog({
  open,
  onOpenChange,
  styles,
  hostedIncluded,
  hostedConfigured,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  styles: CreativeSavedStyle[];
  hostedIncluded: boolean;
  hostedConfigured: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const [selected, setSelected] = useState("new"),
    [draft, setDraft] = useState<CreativeStyle>({ ...DEFAULT_CREATIVE_STYLE }),
    [frames, setFrames] = useState<CreativeFrame[]>([]),
    [pending, setPending] = useState(""),
    [error, setError] = useState(""),
    [analyzed, setAnalyzed] = useState(false);
  useEffect(() => {
    if (open) {
      setSelected("new");
      setDraft({ ...DEFAULT_CREATIVE_STYLE, name: "My visual style" });
      setFrames([]);
      setError("");
      setAnalyzed(false);
    }
  }, [open]);
  const run = async (label: string, work: () => Promise<void>) => {
    setPending(label);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The style could not be updated.");
    } finally {
      setPending("");
    }
  };
  const field = (patch: Partial<CreativeStyle>) => setDraft((prev) => ({ ...prev, ...patch }));
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!pending) onOpenChange(value);
      }}
    >
      <DialogContent className="studio-dialog creative-style-dialog">
        <DialogHeader>
          <DialogTitle>Your creative signature</DialogTitle>
          <DialogDescription>
            Give your content a familiar feeling. Your saved style works in the GUI, Benny and your
            own Claude.
          </DialogDescription>
        </DialogHeader>
        <label className="studio-field-label">
          Style
          <select
            className="studio-input"
            value={selected}
            onChange={(e) => {
              const value = e.target.value;
              setSelected(value);
              setDraft(
                value === "new"
                  ? { ...DEFAULT_CREATIVE_STYLE, name: "My visual style" }
                  : styles.find((s) => s.id === value)!.style,
              );
              setFrames([]);
              setAnalyzed(false);
            }}
          >
            <option value="new">Create a new style</option>
            {styles.map((s) => (
              <option key={s.id} value={s.id}>
                {s.style.name}
              </option>
            ))}
          </select>
        </label>
        <label className="studio-field-label">
          Give it a name
          <input
            className="studio-input"
            maxLength={100}
            value={draft.name}
            onChange={(e) => field({ name: e.target.value })}
          />
        </label>
        <label className="studio-field-label">
          What makes it feel like you?
          <textarea
            className="studio-textarea"
            rows={3}
            maxLength={6000}
            value={draft.direction}
            onChange={(e) => field({ direction: e.target.value })}
          />
        </label>
        <div className="creative-palette-fields">
          {(["accent", "background", "foreground"] as const).map((key) => (
            <label key={key}>
              <input
                aria-label={`${key} color`}
                type="color"
                value={draft[key]}
                onChange={(e) => field({ [key]: e.target.value })}
              />
              <span>{key}</span>
            </label>
          ))}
        </div>
        <div className="creative-field-pair">
          <label className="studio-field-label">
            Typography
            <select
              className="studio-input"
              value={draft.typography}
              onChange={(e) => field({ typography: e.target.value as CreativeStyle["typography"] })}
            >
              <option value="editorial">Editorial serif</option>
              <option value="sans">Simple sans</option>
              <option value="bold">Bold & clear</option>
            </select>
          </label>
          <label className="studio-field-label">
            Pacing
            <select
              className="studio-input"
              value={draft.pacing}
              onChange={(e) => field({ pacing: e.target.value as CreativeStyle["pacing"] })}
            >
              <option value="calm">Let it breathe</option>
              <option value="balanced">A steady rhythm</option>
              <option value="quick">Quick & bright</option>
            </select>
          </label>
        </div>
        <div className="creative-reference-strip">
          {frames.map((frame, index) => (
            <img
              key={index}
              src={`data:${frame.mimeType};base64,${frame.base64}`}
              alt={`Style reference ${index + 1}`}
            />
          ))}
        </div>
        <div className="studio-export-row">
          <label className="studio-button studio-button-light studio-file-label">
            <ImagePlus size={15} />
            Add style references
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              disabled={Boolean(pending)}
              onChange={(e) => {
                const files = Array.from(e.target.files || []).slice(0, 6);
                void run("Preparing references…", async () => {
                  if (files.some((f) => f.size > 20 * 1024 * 1024))
                    throw new Error("Choose images under 20 MB.");
                  const prepared: CreativeFrame[] = [],
                    keys: string[] = [];
                  for (const file of files) {
                    prepared.push(await imageReferenceFrame(file));
                    const uploaded = await uploadFileResult(file, "image");
                    keys.push(uploaded.key);
                  }
                  setFrames(prepared);
                  field({ referenceKeys: keys });
                });
              }}
            />
          </label>
          <button
            className="studio-button studio-button-light"
            disabled={Boolean(pending) || !frames.length || !hostedIncluded || !hostedConfigured}
            onClick={() =>
              void run("Finding your style…", async () => {
                const result = await analyzeCreativeStyle({
                  data: { direction: draft.direction, images: frames },
                });
                setDraft({ ...result, referenceKeys: draft.referenceKeys });
                setAnalyzed(true);
              })
            }
          >
            <Sparkles size={15} />
            Understand my style
          </button>
        </div>
        {!hostedIncluded && (
          <p className="studio-help">
            Your own Claude can analyze your references and save a style through MCP. Hosted
            analysis is included with Creator Plus.
          </p>
        )}
        {hostedIncluded && !hostedConfigured && (
          <p className="studio-help">
            Hosted analysis is currently unavailable. You can describe your style or use your own
            Claude through MCP.
          </p>
        )}
        {analyzed && (
          <p className="studio-help">
            <Palette size={14} />
            Your references inspired this draft. Adjust the details, then save it.
          </p>
        )}
        {error && (
          <p className="studio-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="studio-button"
          disabled={Boolean(pending) || !draft.name.trim()}
          onClick={() =>
            void run("Saving style…", async () => {
              const existing = styles.find((s) => s.id === selected);
              await saveCreativeStyle({
                data: {
                  id: existing?.id || crypto.randomUUID(),
                  expectedRevision: existing?.revision || 0,
                  style: draft,
                },
              });
              await onSaved();
              onOpenChange(false);
            })
          }
        >
          <Check size={15} />
          {pending || "Save visual style"}
        </button>
      </DialogContent>
    </Dialog>
  );
}

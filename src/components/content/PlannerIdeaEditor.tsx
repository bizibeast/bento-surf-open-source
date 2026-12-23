import { useState } from "react";
import { ArrowRight, ExternalLink, Plus, Trash2 } from "lucide-react";
import type { BrainItem } from "@/lib/content-brain";
import {
  plannerDetails,
  PLANNER_STAGES,
  PLANNER_FORMATS,
  PLANNER_PILLARS,
  PLANNER_PLATFORMS,
  type PlannerDetails,
} from "@/lib/content-planner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type PlannerIdeaInput = {
  id?: string;
  expectedUpdatedAt?: string;
  title: string;
  content: string;
  planner: PlannerDetails;
};
export function PlannerIdeaEditor({
  idea,
  plannedDate,
  onClose,
  onSave,
  onAskAgent,
  assistantName,
}: {
  idea?: BrainItem;
  plannedDate?: string;
  onClose: () => void;
  onSave: (input: PlannerIdeaInput) => Promise<void>;
  onAskAgent: (prompt: string) => void;
  assistantName: string;
}) {
  const [title, setTitle] = useState(idea?.title || "");
  const [content, setContent] = useState(idea?.content || "");
  const [plan, setPlan] = useState<PlannerDetails>(() => ({
    ...plannerDetails(idea),
    ...(plannedDate ? { plannedDate } : {}),
  }));
  const [tab, setTab] = useState<"plan" | "research">("plan");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const update = <K extends keyof PlannerDetails>(key: K, value: PlannerDetails[K]) =>
    setPlan((p) => ({ ...p, [key]: value }));
  const locked = Boolean(idea?.locked);
  async function save() {
    setSaving(true);
    setError("");
    try {
      await onSave({
        ...(idea ? { id: idea.id, expectedUpdatedAt: idea.updatedAt } : {}),
        title: title.trim(),
        content: content.trim() || title.trim(),
        planner: plan,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your idea could not be saved.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="studio-dialog planner-editor">
        <DialogHeader>
          <DialogTitle>{idea ? "Your idea, taking shape." : "Catch that idea."}</DialogTitle>
          <DialogDescription>
            Plan the work and collect your research. A planned date does not schedule a post.
          </DialogDescription>
        </DialogHeader>
        <div className="studio-segmented" aria-label="Idea editor view">
          <button aria-pressed={tab === "plan"} onClick={() => setTab("plan")}>
            Plan & develop
          </button>
          <button aria-pressed={tab === "research"} onClick={() => setTab("research")}>
            Research notebook
          </button>
        </div>
        <fieldset disabled={saving || locked} className="planner-editor-fields">
          <label className="studio-field-label">
            Give it a title
            <input
              className="studio-input"
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="That thing I wish I’d known earlier…"
            />
          </label>
          {tab === "plan" ? (
            <>
              <label className="studio-field-label">
                Notes, hooks, or inspiration
                <textarea
                  className="studio-textarea"
                  rows={3}
                  maxLength={6000}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Start with a thought. Make it yours."
                />
              </label>
              <div className="planner-editor-grid">
                <label className="studio-field-label">
                  Production stage
                  <select
                    className="studio-input"
                    value={plan.stage}
                    onChange={(e) => update("stage", e.target.value as PlannerDetails["stage"])}
                  >
                    {Object.entries(PLANNER_STAGES).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="studio-field-label">
                  Planned date
                  <input
                    type="date"
                    className="studio-input"
                    value={plan.plannedDate || ""}
                    onChange={(e) => update("plannedDate", e.target.value || null)}
                  />
                </label>
                <label className="studio-field-label">
                  Format
                  <select
                    className="studio-input"
                    value={plan.format}
                    onChange={(e) => update("format", e.target.value as PlannerDetails["format"])}
                  >
                    {PLANNER_FORMATS.map((id) => (
                      <option key={id} value={id}>
                        {id === "unspecified" ? "Choose a format" : id}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="studio-field-label">
                  Priority
                  <select
                    className="studio-input"
                    value={plan.priority}
                    onChange={(e) =>
                      update("priority", e.target.value as PlannerDetails["priority"])
                    }
                  >
                    {["low", "medium", "high"].map((id) => (
                      <option key={id}>{id}</option>
                    ))}
                  </select>
                </label>
                <label className="studio-field-label">
                  Content pillar
                  <select
                    className="studio-input"
                    value={plan.pillar}
                    onChange={(e) => update("pillar", e.target.value as PlannerDetails["pillar"])}
                  >
                    {PLANNER_PILLARS.map((id) => (
                      <option key={id} value={id}>
                        {id === "unspecified" ? "Choose a pillar" : id}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <fieldset>
                <legend className="studio-field-label">Platforms</legend>
                <div className="planner-platforms">
                  {PLANNER_PLATFORMS.map((platform) => (
                    <label key={platform}>
                      <input
                        type="checkbox"
                        checked={plan.platforms.includes(platform)}
                        onChange={(e) =>
                          update(
                            "platforms",
                            e.target.checked
                              ? [...plan.platforms, platform]
                              : plan.platforms.filter((p) => p !== platform),
                          )
                        }
                      />
                      {platform === "twitter" ? "X" : platform}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="studio-field-label">
                Opening hook
                <input
                  className="studio-input"
                  maxLength={500}
                  value={plan.hook}
                  onChange={(e) => update("hook", e.target.value)}
                  placeholder="The first line that makes someone stay…"
                />
              </label>
            </>
          ) : (
            <>
              <label className="studio-field-label">
                Products & shortlist
                <textarea
                  className="studio-textarea"
                  rows={3}
                  maxLength={6000}
                  value={plan.research.shortlist}
                  onChange={(e) =>
                    update("research", { ...plan.research, shortlist: e.target.value })
                  }
                  placeholder="Products, topics, or points to compare. One per line."
                />
              </label>
              <label className="studio-field-label">
                Hooks to try
                <textarea
                  className="studio-textarea"
                  rows={3}
                  maxLength={6000}
                  value={plan.research.hooks}
                  onChange={(e) => update("research", { ...plan.research, hooks: e.target.value })}
                  placeholder="Collect a few opening lines."
                />
              </label>
              <div>
                <label className="studio-field-label" htmlFor="planner-reference">
                  Similar videos & references
                </label>
                <div className="planner-reference-add">
                  <input
                    id="planner-reference"
                    className="studio-input"
                    type="url"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="https://…"
                  />
                  <button
                    className="studio-button-secondary"
                    disabled={plan.research.references.length >= 20 || !reference.trim()}
                    onClick={() => {
                      try {
                        const url = new URL(reference.trim());
                        if (!["https:", "http:"].includes(url.protocol)) throw Error();
                        update("research", {
                          ...plan.research,
                          references: [...plan.research.references, { url: url.href, note: "" }],
                        });
                        setReference("");
                        setError("");
                      } catch {
                        setError("Add a valid HTTP or HTTPS link.");
                      }
                    }}
                  >
                    <Plus size={14} />
                    Add
                  </button>
                </div>
                {plan.research.references.map((ref, index) => (
                  <div className="planner-reference" key={index}>
                    <a href={ref.url} target="_blank" rel="noreferrer">
                      {new URL(ref.url).hostname}
                      <ExternalLink size={12} />
                    </a>
                    <input
                      aria-label={`What works in reference ${index + 1}`}
                      className="studio-input"
                      maxLength={1000}
                      value={ref.note}
                      placeholder="What works about this?"
                      onChange={(e) =>
                        update("research", {
                          ...plan.research,
                          references: plan.research.references.map((r, i) =>
                            i === index ? { ...r, note: e.target.value } : r,
                          ),
                        })
                      }
                    />
                    <button
                      aria-label={`Remove reference ${index + 1}`}
                      onClick={() =>
                        update("research", {
                          ...plan.research,
                          references: plan.research.references.filter((_, i) => i !== index),
                        })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
              <label className="studio-field-label">
                Research notes
                <textarea
                  className="studio-textarea"
                  rows={5}
                  maxLength={12000}
                  value={plan.research.notes}
                  onChange={(e) => update("research", { ...plan.research, notes: e.target.value })}
                  placeholder="What have you learned? Keep sources and claims together."
                />
              </label>
            </>
          )}
        </fieldset>
        {locked && (
          <p className="studio-notice">
            This idea is locked in Brain. Unlock it there before editing.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="planner-editor-footer">
          <button
            className="studio-text-button"
            onClick={() =>
              onAskAgent(
                `Help ${tab === "research" ? "research" : "develop"} this content idea. ${idea ? `Read saved idea ${idea.id} in get_creative_planner first.` : ""}\n${title}\n${content}\nHook: ${plan.hook}\nResearch: ${JSON.stringify(plan.research)}\nCreate a ${plan.format === "unspecified" ? "content" : plan.format} draft and shot list for review. Do not publish or schedule.`,
              )
            }
          >
            {tab === "research" ? "Research" : "Develop"} with {assistantName}
            <ArrowRight size={14} />
          </button>
          <button
            className="studio-button"
            disabled={!title.trim() || saving || locked}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : idea ? "Save changes" : "Save idea"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

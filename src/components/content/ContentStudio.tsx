import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CalendarDays,
  Check,
  Film,
  Image,
  Layers,
  Palette,
  Sparkles,
} from "lucide-react";
import type { BrainItem, BrainItemInput } from "@/lib/content-brain";
import { studioAgentPrompt, type StudioTool } from "@/lib/creative-studio-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StudioArtwork } from "./StudioArtwork";
import { StudioCarousel } from "./StudioCarousel";
import { StudioThumbnail } from "./StudioThumbnail";
import { StudioVideo } from "./StudioVideo";
import "./content-studio.css";

const tools = [
  {
    id: "carousel",
    title: "Carousel generator",
    kicker: "ONE IDEA. A WHOLE STORY.",
    description: "Turn your thoughts into a story worth swiping through.",
    icon: Layers,
    action: "Create a carousel",
  },
  {
    id: "thumbnail",
    title: "Thumbnail studio",
    kicker: "MAKE THE FIRST IMPRESSION.",
    description: "Give your next video a cover that feels like you.",
    icon: Image,
    action: "Make a thumbnail",
  },
  {
    id: "video",
    title: "Video editor",
    kicker: "FIND YOUR FLOW.",
    description: "Shape your footage. Find the moment. Tell your story.",
    icon: Film,
    action: "Edit a video",
  },
] as const;

export function ContentStudio({
  tool,
  onToolChange,
  onAskAgent,
  onPlanner,
  onBrain,
  items = [],
  loading = false,
  error,
  onRetry,
  onSaveStyle,
  children,
  onStyleOpen,
  assistantName = "Benny",
  brainLabel = "Explore your Brain",
}: {
  tool?: StudioTool;
  onToolChange: (tool?: StudioTool) => void;
  onAskAgent: (prompt: string) => void;
  onPlanner: () => void;
  onBrain: () => void;
  items?: BrainItem[];
  loading?: boolean;
  error?: string;
  onRetry: () => void;
  onSaveStyle: (item: BrainItemInput) => Promise<void>;
  children?: ReactNode;
  onStyleOpen?: () => void;
  assistantName?: string;
  brainLabel?: string;
}) {
  const style = items.find(
    (item) =>
      item.kind === "instruction" &&
      item.status === "confirmed" &&
      item.tags?.includes("visual-style"),
  );
  const [styleOpen, setStyleOpen] = useState(false);
  const [styleDraft, setStyleDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const openStyle = () => {
    if (onStyleOpen) {
      onStyleOpen();
      return;
    }
    setStyleDraft(style?.content || "");
    setSaveError("");
    setStyleOpen(true);
  };
  return (
    <section className="studio-workspace" aria-label="Create studio">
      {tool ? (
        <>
          <button className="studio-back" onClick={() => onToolChange()}>
            <ArrowLeft size={15} /> All creative tools
          </button>
          <nav className="studio-tool-tabs" aria-label="Creative tools">
            {tools.map((item) => (
              <button
                key={item.id}
                aria-current={tool === item.id ? "page" : undefined}
                onClick={() => onToolChange(item.id)}
              >
                <item.icon size={15} />
                {item.title}
              </button>
            ))}
          </nav>
          <StudioToolWorkspace
            key={tool}
            tool={tool}
            style={style?.content || ""}
            onAskAgent={onAskAgent}
            onStyle={openStyle}
          />
        </>
      ) : (
        <>
          <header className="studio-heading">
            <div>
              <p className="studio-eyebrow">
                <span /> YOUR CREATIVE SPACE
              </p>
              <h1>
                A little spark.
                <br />A lot of <em>possibility.</em>
              </h1>
              <p>From the first idea to the final frame. Make something that’s yours.</p>
            </div>
            <button
              className="studio-button studio-button-light"
              onClick={() =>
                onAskAgent(
                  "Help me find my next content idea using my saved visual styles, inspiration, and what has worked for my audience.",
                )
              }
            >
              <Bot size={17} /> Dream it up with {assistantName} <ArrowUpRight size={15} />
            </button>
          </header>
          <div className="studio-section-label">
            <h2>What will you create today?</h2>
            <span>YOUR IDEAS, MEET YOUR TOOLS</span>
          </div>
          <div className="studio-tool-grid">
            {tools.map((item) => (
              <button
                key={item.id}
                className={`studio-tool-card studio-tool-${item.id}`}
                onClick={() => onToolChange(item.id)}
              >
                <div className="studio-tool-top">
                  <span>
                    <item.icon size={16} />
                    {item.title}
                  </span>
                  <ArrowUpRight size={18} />
                </div>
                <StudioArtwork tool={item.id} />
                <div className="studio-tool-copy">
                  <p className="studio-eyebrow">{item.kicker}</p>
                  <h3>{item.description}</h3>
                  <span className="studio-tool-cta">
                    {item.action}
                    <ArrowRight size={16} />
                  </span>
                </div>
              </button>
            ))}
          </div>
          {children}
          <div className="studio-bottom-grid">
            <section className="studio-style-card">
              <div className="studio-style-swatches" aria-hidden="true">
                <i />
                <i />
                <i />
                <span>Aa</span>
              </div>
              <div>
                <p className="studio-eyebrow">A STYLE THAT’S ALL YOU</p>
                <h2>{style ? "Your creative signature." : "Make it unmistakably you."}</h2>
                <p>
                  {loading
                    ? "Loading your visual style…"
                    : style
                      ? "Your saved direction travels with Benny, from carousels to covers."
                      : "Share your references, favorite layouts, and creative rules. Give Benny a feel for your style."}
                </p>
              </div>
              <button
                className="studio-button studio-button-light"
                disabled={loading || Boolean(error)}
                onClick={openStyle}
              >
                <Palette size={15} />
                {style ? "Edit your style" : "Add your style"}
                <ArrowUpRight size={14} />
              </button>
            </section>
            <button className="studio-planner-card" onClick={onPlanner}>
              <div>
                <CalendarDays size={21} />
                <ArrowUpRight size={17} />
              </div>
              <h2>
                Good ideas need
                <br />a place to land.
              </h2>
              <p>Give your next week some shape.</p>
              <span>
                Open content planner <ArrowRight size={15} />
              </span>
            </button>
          </div>
          <div className="studio-footer-note">
            <Bot size={17} />
            <p>
              {assistantName} brings your ideas, voice, and references together. You make the final
              call.
            </p>
            <button onClick={onBrain}>
              {brainLabel} <ArrowRight size={14} />
            </button>
          </div>
        </>
      )}
      {error && (
        <div className="studio-notice" role="alert">
          {error} <button onClick={onRetry}>Try again</button>
        </div>
      )}
      <Dialog
        open={styleOpen}
        onOpenChange={(open) => {
          if (!saving) setStyleOpen(open);
        }}
      >
        <DialogContent className="studio-dialog">
          <DialogHeader>
            <DialogTitle>Your creative signature</DialogTitle>
            <DialogDescription>
              Save your visual direction in Brain so Benny can use it across your content.
            </DialogDescription>
          </DialogHeader>
          <label className="studio-field-label" htmlFor="studio-style">
            What makes your content feel like you?
          </label>
          <textarea
            id="studio-style"
            className="studio-textarea"
            rows={8}
            maxLength={6000}
            value={styleDraft}
            onChange={(e) => setStyleDraft(e.target.value)}
            placeholder="Big editorial headings, generous space, warm photography. Keep copy short. Reference links: …"
          />
          <p className="studio-help">
            Describe what you like about each reference. Add example images in Brain → Media for
            Benny to use.
          </p>
          {saveError && <p role="alert">{saveError}</p>}
          <button
            className="studio-button"
            disabled={saving || !styleDraft.trim() || loading || Boolean(error)}
            onClick={async () => {
              setSaving(true);
              setSaveError("");
              try {
                await onSaveStyle({
                  id: style?.id,
                  kind: "instruction",
                  title: "My visual style",
                  content: styleDraft,
                  tags: [...new Set([...(style?.tags || []), "visual-style"])],
                  provenance: "creator",
                  status: "confirmed",
                  locked: style?.locked ?? false,
                });
                setStyleOpen(false);
              } catch (e) {
                setSaveError(e instanceof Error ? e.message : "Your style could not be saved.");
              } finally {
                setSaving(false);
              }
            }}
          >
            <Check size={15} />
            {saving ? "Saving…" : "Save style to Brain"}
          </button>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function StudioToolWorkspace({
  tool,
  style,
  onAskAgent,
  onStyle,
}: {
  tool: StudioTool;
  style: string;
  onAskAgent: (prompt: string) => void;
  onStyle: () => void;
}) {
  const [topic, setTopic] = useState("");
  const [platform, setPlatform] = useState<"instagram" | "linkedin" | "youtube" | "tiktok">(
    tool === "thumbnail" ? "youtube" : "instagram",
  );
  const [slides, setSlides] = useState(5);
  const titles = {
    carousel: ["A story worth", "swiping for.", "Start with an idea. Make each slide count."],
    thumbnail: [
      "Make them",
      "look twice.",
      "A clear headline. Your visual style. One memorable first impression.",
    ],
    video: [
      "Your footage.",
      "Your rhythm.",
      "Preview, trim, and export. Bring Benny in to shape your story.",
    ],
  };
  const title = titles[tool];
  return (
    <>
      <header className="studio-editor-heading">
        <p className="studio-eyebrow">{tools.find((item) => item.id === tool)?.title}</p>
        <h1>
          {title[0]} <em>{title[1]}</em>
        </h1>
        <p>{title[2]}</p>
      </header>
      <div className="studio-editor-layout">
        <aside className="studio-brief">
          <div className="studio-panel-heading">
            <Sparkles size={17} />
            <h2>The creative brief</h2>
          </div>
          <label className="studio-field-label" htmlFor="studio-topic">
            {tool === "video" ? "What’s the story?" : "What’s your idea?"}
          </label>
          <textarea
            id="studio-topic"
            className="studio-textarea"
            rows={5}
            maxLength={4000}
            placeholder={
              tool === "video"
                ? "Describe your footage or paste a timestamped transcript. What should the viewer take away?"
                : "A lesson you learned, a launch, a story you want to tell…"
            }
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
          <label className="studio-field-label" htmlFor="studio-platform">
            Made for
          </label>
          <select
            id="studio-platform"
            className="studio-input"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as typeof platform)}
          >
            <option value="instagram">Instagram</option>
            <option value="linkedin">LinkedIn</option>
            <option value="youtube">YouTube</option>
            <option value="tiktok">TikTok</option>
          </select>
          {tool === "carousel" && (
            <>
              <label className="studio-field-label" htmlFor="studio-slides">
                Number of slides
              </label>
              <select
                id="studio-slides"
                className="studio-input"
                value={slides}
                onChange={(e) => setSlides(Number(e.target.value))}
              >
                {Array.from({ length: 9 }, (_, i) => i + 2).map((n) => (
                  <option key={n} value={n}>
                    {n} slides
                  </option>
                ))}
              </select>
            </>
          )}
          <button className="studio-style-inline" onClick={onStyle}>
            <Palette size={16} />
            <span>{style ? "Your visual style is included" : "Add your visual style"}</span>
            <ArrowUpRight size={14} />
          </button>
          <button
            className="studio-button"
            disabled={!topic.trim()}
            onClick={() => onAskAgent(studioAgentPrompt({ tool, topic, platform, slides, style }))}
          >
            <Sparkles size={15} />
            {tool === "video"
              ? "Plan the edit with Benny"
              : tool === "thumbnail"
                ? "Develop with Benny"
                : "Generate with Benny"}
            <ArrowRight size={15} />
          </button>
          <p className="studio-help">
            Opens a new Benny conversation with this brief for you to review and send.
            {tool === "video"
              ? " Your local video stays here; attach footage in chat for context."
              : ""}
          </p>
        </aside>
        <div className="studio-editor-canvas">
          {tool === "carousel" ? (
            <StudioCarousel count={slides} />
          ) : tool === "thumbnail" ? (
            <StudioThumbnail />
          ) : (
            <StudioVideo />
          )}
        </div>
      </div>
    </>
  );
}

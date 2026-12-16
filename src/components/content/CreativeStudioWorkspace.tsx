import { toast } from "sonner";
import { creativeClaudePrompt } from "@/lib/creative-handoff";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight, Check, Clock3, Palette, Plus, Sparkles } from "lucide-react";
import { ContentStudio } from "./ContentStudio";
import { StudioArtwork } from "./StudioArtwork";
import { CreativeProjectEditor } from "./CreativeProjectEditor";
import { CreativeStyleDialog } from "./CreativeStyleDialog";
import { getCreativeWorkspace, saveCreativeProject } from "@/lib/creative-studio.functions";
import { CREATIVE_TEMPLATES, creativeTemplate, type CreativeKind } from "@/lib/creative-studio";
import type { StudioTool } from "@/lib/creative-studio-ui";
import "./creative-workspace.css";

export function CreativeStudioWorkspace({
  tool,
  projectId,
  onNavigate,
  onAskAgent,
  onPlanner,
  onBrain,
}: {
  tool?: StudioTool;
  projectId?: string;
  onNavigate: (project?: string, tool?: StudioTool) => void;
  onAskAgent: (prompt: string) => void;
  onPlanner: () => void;
  onBrain: () => void;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const workspace = useQuery({
    queryKey: ["creative-workspace"],
    queryFn: () => getCreativeWorkspace(),
    staleTime: 15000,
    refetchOnWindowFocus: true,
  });
  const [stylesOpen, setStylesOpen] = useState(false),
    [creating, setCreating] = useState(false),
    [error, setError] = useState("");
  const styles = workspace.data?.styles || [];
  const refresh = () => client.invalidateQueries({ queryKey: ["creative-workspace"] });
  const create = async (id: string) => {
    setCreating(true);
    setError("");
    try {
      const template = CREATIVE_TEMPLATES.find((t) => t.id === id)!;
      const project = await saveCreativeProject({
        data: {
          id: crypto.randomUUID(),
          expectedRevision: 0,
          title: template.title,
          templateId: id,
          document: creativeTemplate(id, styles[0]?.style),
        },
      });
      await refresh();
      onNavigate(project.id, project.document.kind);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your project could not be created.");
    } finally {
      setCreating(false);
    }
  };
  const templateGallery = (kind?: CreativeKind) => (
    <section className="creative-shelf" aria-label="Creative templates">
      <div className="studio-section-label">
        <div>
          <p className="studio-eyebrow">A LITTLE HEAD START</p>
          <h2>Start with something lovely.</h2>
        </div>
        <span>MADE TO MAKE YOUR OWN</span>
      </div>
      <div className="creative-template-grid">
        {CREATIVE_TEMPLATES.filter((t) => !kind || t.kind === kind).map((t) => (
          <button
            key={t.id}
            className={`creative-template studio-tint-${t.tint}`}
            onClick={() => void create(t.id)}
            disabled={creating || !workspace.data}
          >
            <StudioArtwork tool={t.kind} />
            <div>
              <span>{t.tag}</span>
              <h3>{t.title}</h3>
              <p>{t.description}</p>
              <b>
                <Plus size={13} />
                Use template
              </b>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
  const notice = (
    <>
      {(error || workspace.error) && (
        <div className="studio-notice" role="alert">
          {error || workspace.error?.message}
          <button onClick={() => void workspace.refetch()}>Try again</button>
        </div>
      )}
      {workspace.isPending && (
        <p className="studio-help" role="status">
          Gathering your creative things…
        </p>
      )}
    </>
  );
  return (
    <>
      {projectId ? (
        <CreativeProjectEditor
          key={projectId}
          id={projectId}
          workspaceId={workspace.data?.workspaceId}
          styles={styles}
          hostedIncluded={workspace.data?.hostedIncluded ?? false}
          hostedConfigured={workspace.data?.hostedConfigured ?? false}
          onBack={() => onNavigate()}
          onStyle={() => setStylesOpen(true)}
          onSaved={refresh}
        />
      ) : tool ? (
        <section className="studio-workspace">
          <button className="studio-back" onClick={() => onNavigate()}>
            <ArrowLeft size={15} />
            All creative tools
          </button>
          <header className="studio-heading">
            <div>
              <p className="studio-eyebrow">YOUR NEXT {tool.toUpperCase()}</p>
              <h1>
                A good beginning.
                <br />
                <em>Your own finishing touch.</em>
              </h1>
              <p>Pick a template. Make it yours with your AI or your own hands.</p>
            </div>
          </header>
          {notice}
          {templateGallery(tool)}
        </section>
      ) : (
        <ContentStudio
          onToolChange={(value) => onNavigate(undefined, value)}
          assistantName={workspace.data?.hostedIncluded ? "Benny" : "Claude"}
          brainLabel={workspace.data?.hostedIncluded ? "Explore your Brain" : "Connect your Claude"}
          onAskAgent={(prompt) => {
            if (workspace.data?.hostedIncluded) onAskAgent(prompt);
            else
              void navigator.clipboard
                .writeText(creativeClaudePrompt(prompt, workspace.data?.workspaceId))
                .then(() => toast.success("Prompt copied. Paste it into your connected Claude."))
                .catch(() =>
                  setError(
                    "Your browser could not copy the prompt. Connect Claude from the MCP page.",
                  ),
                );
          }}
          onPlanner={onPlanner}
          onBrain={() => {
            if (workspace.data?.hostedIncluded) onBrain();
            else void navigate({ to: "/mcp" });
          }}
          onRetry={() => void workspace.refetch()}
          loading={workspace.isPending}
          onSaveStyle={async () => {
            setStylesOpen(true);
          }}
          onStyleOpen={() => setStylesOpen(true)}
        >
          {notice}
          <div className="creative-companion-banner">
            <div className="creative-companion-face" aria-hidden="true">
              <span>✦</span>
              <i>•ᴗ•</i>
            </div>
            <div>
              <p className="studio-eyebrow">YOUR AI. YOUR LITTLE CREATIVE WORLD.</p>
              <h2>Claude brings the ideas. Bento brings them to life.</h2>
              <p>Skills, templates and visual editors, connected to the Claude you already use.</p>
            </div>
            <Link to="/mcp" className="studio-button studio-button-light">
              Connect your Claude <ArrowUpRight size={15} />
            </Link>
          </div>
          <section className="creative-shelf" aria-label="Recent projects">
            <div className="studio-section-label">
              <div>
                <p className="studio-eyebrow">PICK UP WHERE YOU LEFT OFF</p>
                <h2>On your creative desk</h2>
              </div>
              <span>{workspace.data?.projects.length || 0} PROJECTS</span>
            </div>
            {workspace.data?.projects.length ? (
              <div className="creative-project-grid">
                {workspace.data.projects.slice(0, 8).map((p) => (
                  <button
                    className="creative-project-card"
                    key={p.id}
                    onClick={() => onNavigate(p.id, p.document.kind)}
                  >
                    <div
                      className={`creative-project-art studio-tint-${p.document.kind === "carousel" ? "sky" : p.document.kind === "thumbnail" ? "lavender" : "rose"}`}
                    >
                      {p.outputs[0]?.mimeType.startsWith("image/") ? (
                        <img src={p.outputs[0].url} alt="" />
                      ) : (
                        <StudioArtwork tool={p.document.kind} />
                      )}
                    </div>
                    <div>
                      <span>{p.document.kind}</span>
                      <h3>{p.title}</h3>
                      <p>
                        {p.outputRevision === p.revision ? (
                          <>
                            <Check size={12} />
                            Export ready
                          </>
                        ) : (
                          <>
                            <Clock3 size={12} />
                            In the making
                          </>
                        )}
                        <small>
                          {new Date(p.updatedAt).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                          })}
                        </small>
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="creative-empty-desk">
                <Sparkles size={24} />
                <div>
                  <h3>Your next favorite thing starts here.</h3>
                  <p>
                    Choose a tool above or a template below. Projects made by Claude will appear
                    here too.
                  </p>
                </div>
              </div>
            )}
          </section>
          {templateGallery()}
          {styles.length > 0 && (
            <button className="creative-style-saved" onClick={() => setStylesOpen(true)}>
              <Palette size={18} />
              <span>
                {styles.length} saved {styles.length === 1 ? "style" : "styles"} ·{" "}
                {styles[0].style.name}
              </span>
              <ArrowUpRight size={15} />
            </button>
          )}
        </ContentStudio>
      )}
      <CreativeStyleDialog
        open={stylesOpen}
        onOpenChange={setStylesOpen}
        styles={styles}
        hostedIncluded={workspace.data?.hostedIncluded ?? false}
        hostedConfigured={workspace.data?.hostedConfigured ?? false}
        onSaved={refresh}
      />
    </>
  );
}

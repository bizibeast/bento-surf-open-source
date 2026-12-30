import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ImagePlus,
  Palette,
  Plus,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  getCreativeProject,
  getCreativeManifest,
  saveCreativeProject,
  exportCreativeImages,
  generateCreativeArtifact,
  saveCreativeOutputs,
} from "@/lib/creative-studio.functions";
import {
  creativeDocumentSchema,
  creativeDuration,
  type CreativeDocument,
  type CreativeProject,
  type CreativeSavedStyle,
  type CreativeVideoDocument,
} from "@/lib/creative-studio";
import { creativeImageSvg } from "@/lib/creative-image-layout";
import {
  downloadCreativeSource,
  imageReferenceFrame,
  videoReferenceFrames,
} from "@/lib/creative-media";
import { downloadStudioBlob } from "@/lib/creative-studio-ui";
import { uploadFileResult } from "@/lib/upload";
import type { CreativeFrame } from "@/lib/creative-claude.server";

export function CreativeProjectEditor({
  id,
  workspaceId,
  styles,
  hostedIncluded,
  hostedConfigured,
  onBack,
  onStyle,
  onSaved,
}: {
  id: string;
  workspaceId?: string;
  styles: CreativeSavedStyle[];
  hostedIncluded: boolean;
  hostedConfigured: boolean;
  onBack: () => void;
  onStyle: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["creative-project", id],
    queryFn: () => getCreativeProject({ data: { id } }),
    refetchInterval: 8000,
  });
  const [project, setProject] = useState<CreativeProject | null>(null),
    [doc, setDoc] = useState<CreativeDocument | null>(null),
    [title, setTitle] = useState(""),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [brief, setBrief] = useState(""),
    [selected, setSelected] = useState(0),
    [imageData, setImageData] = useState(""),
    [sourceUrl, setSourceUrl] = useState(""),
    [source, setSource] = useState<Blob | null>(null),
    [frames, setFrames] = useState<CreativeFrame[]>([]),
    [progress, setProgress] = useState<number | null>(null);
  const exportJob = useRef<AbortController | null>(null),
    dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useEffect(() => () => exportJob.current?.abort(), []);
  useEffect(() => {
    const next = query.data;
    if (next && (!project || (!dirty && !pending && next.revision !== project.revision))) {
      setProject(next);
      setDoc(next.document);
      setTitle(next.title);
      setDirty(false);
    } else if (next && project && !dirty && !pending && next.updatedAt !== project.updatedAt)
      setProject(next);
  }, [query.data, project, dirty, pending]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const uploadedSource = useRef<{ key: string; blob: Blob; frames: CreativeFrame[] } | null>(null);
  const sourceKey =
    doc?.kind === "video" ? doc.sourceKey : doc?.kind === "thumbnail" ? doc.imageKey : null;
  useEffect(() => {
    if (!sourceKey) {
      setSource(null);
      setSourceUrl("");
      setImageData("");
      return;
    }
    const controller = new AbortController();
    let url = "";
    setFrames([]);
    setSource(null);
    setSourceUrl("");
    void (async () => {
      if (uploadedSource.current?.key === sourceKey) {
        const local = uploadedSource.current;
        setSource(local.blob);
        setFrames(local.frames);
        url = URL.createObjectURL(local.blob);
        setSourceUrl(url);
        if (local.frames[0] && local.blob.type.startsWith("image/"))
          setImageData(`data:image/jpeg;base64,${local.frames[0].base64}`);
        return;
      }
      const manifest = await getCreativeManifest({ data: { id } });
      const asset = manifest.assets.find((a) => a.key === sourceKey);
      if (!asset) return;
      const blob = await downloadCreativeSource(asset.url, controller.signal);
      if (controller.signal.aborted) return;
      setSource(blob);
      url = URL.createObjectURL(blob);
      setSourceUrl(url);
      if (asset.mimeType.startsWith("image/")) {
        const frame = await imageReferenceFrame(blob);
        if (!controller.signal.aborted)
          setImageData(`data:${frame.mimeType};base64,${frame.base64}`);
      }
    })().catch((e) => {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Source media could not load.");
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, sourceKey]);
  const update = (next: CreativeDocument) => {
    setDoc(next);
    setDirty(true);
    setNotice("");
  };
  const run = async (label: string, work: () => Promise<void>) => {
    setPending(label);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That change could not be completed.");
    } finally {
      setPending("");
    }
  };
  const saved = async () => {
    if (!doc || !project) throw new Error("Wait for your project to load.");
    if (!dirty) return project;
    const result = await saveCreativeProject({
      data: {
        id,
        expectedRevision: project.revision,
        title,
        templateId: project.templateId,
        document: creativeDocumentSchema.parse(doc),
      },
    });
    setProject(result);
    setDoc(result.document);
    setDirty(false);
    client.setQueryData(["creative-project", id], result);
    await onSaved();
    return result;
  };
  const copyClaude = async () => {
    await saved();
    await navigator.clipboard.writeText(
      `Use my Bento MCP connection. Read get_creative_workflow with resource "skill", then get_creative_project for projectId "${id}"${workspaceId ? ` with workspaceId "${workspaceId}"` : " in my selected workspace"}. ${brief.trim() || "Help me finish this creative project in my saved style."} Edit the shared project with its exact current revision. Render and attach the actual output files; do not publish or schedule.`,
    );
    setNotice("Prompt copied. Paste it into your connected Claude.");
  };
  const exportProject = () =>
    run("Exporting…", async () => {
      const current = await saved();
      if (current.document.kind === "video") {
        if (!source) throw new Error("Add and load the source footage first.");
        const controller = new AbortController();
        exportJob.current = controller;
        setProgress(0);
        let downloaded = false;
        try {
          const { renderCreativeVideo } = await import("@/lib/creative-video-render");
          const blob = await renderCreativeVideo(source, current.document, {
            signal: controller.signal,
            onProgress: setProgress,
          });
          downloadStudioBlob(blob, "bento-edit.mp4");
          downloaded = true;
          setNotice("MP4 downloaded. Saving the export to your project…");
          const uploaded = await uploadFileResult(
            new File([blob], "bento-edit.mp4", { type: "video/mp4" }),
            "video",
            { signal: controller.signal },
          );
          const result = await saveCreativeOutputs({
            data: { id, revision: current.revision, keys: [uploaded.key] },
          });
          setProject(result);
          client.setQueryData(["creative-project", id], result);
          setNotice("Your video is exported and saved to this project.");
        } catch (e) {
          if (controller.signal.aborted) setNotice("Export cancelled.");
          else if (downloaded)
            throw new Error(
              `Your MP4 was downloaded, but the workspace copy could not be saved. ${e instanceof Error ? e.message : "Try exporting again."}`,
            );
          else throw e;
        } finally {
          setProgress(null);
          exportJob.current = null;
        }
      } else {
        const result = await exportCreativeImages({ data: { id, revision: current.revision } });
        setProject(result);
        client.setQueryData(["creative-project", id], result);
        if (result.outputs.length === 1) {
          downloadStudioBlob(
            await downloadCreativeSource(result.outputs[0].url),
            "bento-thumbnail.png",
          );
        } else {
          const { zipSync } = await import("fflate");
          const files: Record<string, Uint8Array> = {};
          for (const [index, asset] of result.outputs.entries())
            files[`slide-${String(index + 1).padStart(2, "0")}.png`] = new Uint8Array(
              await (await downloadCreativeSource(asset.url)).arrayBuffer(),
            );
          downloadStudioBlob(
            new Blob([new Uint8Array(zipSync(files, { level: 0 })).buffer], {
              type: "application/zip",
            }),
            "bento-carousel.zip",
          );
        }
        setNotice("Your images are exported and saved to this project.");
      }
      await onSaved();
    });
  if (query.isError && !project)
    return (
      <section className="studio-workspace">
        <button className="studio-back" onClick={onBack}>
          <ArrowLeft size={15} />
          Your studio
        </button>
        <div className="studio-notice" role="alert">
          {query.error.message}
          <button onClick={() => void query.refetch()}>Try again</button>
        </div>
      </section>
    );
  if (!doc || !project)
    return (
      <section className="studio-workspace" role="status">
        Opening your creative desk…
      </section>
    );
  const active = Math.min(selected, doc.kind === "carousel" ? doc.slides.length - 1 : 0),
    conflict = query.data && query.data.revision !== project.revision;
  const setSlide = (patch: { heading?: string; body?: string }) => {
    if (doc.kind === "carousel")
      update({ ...doc, slides: doc.slides.map((s, i) => (i === active ? { ...s, ...patch } : s)) });
  };
  return (
    <section className="studio-workspace creative-editor">
      <button
        className="studio-back"
        onClick={() => {
          if (!dirty || window.confirm("Leave without saving these changes?")) onBack();
        }}
      >
        <ArrowLeft size={15} />
        Back to your creative desk
      </button>
      <header className="creative-editor-header">
        <div>
          <p className="studio-eyebrow">{doc.kind} · A LITTLE WORK IN PROGRESS</p>
          <input
            aria-label="Project title"
            className="creative-project-title"
            value={title}
            maxLength={160}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
          />
          <p>
            <span className={`creative-save-dot ${dirty ? "is-dirty" : ""}`} />
            {dirty ? "Unsaved changes" : `Saved · revision ${project.revision}`}
            <span>Shared with your connected AI</span>
          </p>
        </div>
        <div className="studio-export-row">
          <button
            className="studio-button studio-button-light"
            disabled={Boolean(pending) || !dirty || !title.trim()}
            onClick={() =>
              void run("Saving…", async () => {
                await saved();
                setNotice("All tucked away. Your project is saved.");
              })
            }
          >
            <Save size={15} />
            Save project
          </button>
          <button
            className="studio-button"
            disabled={Boolean(pending) || !title.trim()}
            onClick={() => void exportProject()}
          >
            <Download size={15} />
            {progress !== null ? `${Math.round(progress * 100)}%` : "Export"}
          </button>
          {progress !== null && (
            <button className="studio-text-button" onClick={() => exportJob.current?.abort()}>
              Cancel export
            </button>
          )}
        </div>
      </header>
      {conflict && (
        <div className="studio-notice" role="alert">
          Claude or another editor saved a newer revision. Your local changes are still here.
          <button
            onClick={() => {
              if (window.confirm("Load the newer revision and discard these local changes?")) {
                const next = query.data!;
                setProject(next);
                setDoc(next.document);
                setTitle(next.title);
                setDirty(false);
              }
            }}
          >
            Load newer revision
          </button>
        </div>
      )}
      {error && (
        <p className="studio-notice" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="creative-success" role="status">
          <Check size={15} />
          {notice}
        </p>
      )}
      {pending && (
        <p className="studio-help" role="status">
          {pending}
        </p>
      )}
      <fieldset
        disabled={Boolean(pending)}
        className="creative-editor-grid"
        style={{ minWidth: 0 }}
      >
        <aside className="studio-brief">
          <div className="studio-panel-heading">
            <Sparkles size={17} />
            <h2>A little direction</h2>
          </div>
          <label className="studio-field-label">
            What shall we make?
            <textarea
              className="studio-textarea"
              value={brief}
              maxLength={6000}
              rows={5}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="Tell a story, simplify an idea, find the best moments…"
            />
          </label>
          <label className="studio-field-label">
            Your visual style
            <select
              className="studio-input"
              value={
                styles.find((s) => JSON.stringify(s.style) === JSON.stringify(doc.style))?.id ||
                "custom"
              }
              onChange={(e) => {
                const style = styles.find((s) => s.id === e.target.value);
                if (style) update({ ...doc, style: style.style });
              }}
            >
              <option value="custom">{doc.style.name}</option>
              {styles.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.style.name}
                </option>
              ))}
            </select>
          </label>
          <button className="studio-style-inline" onClick={onStyle}>
            <Palette size={15} />
            Your style library
            <ArrowUpRight size={14} />
          </button>
          <button
            className="studio-button"
            disabled={Boolean(pending) || !brief.trim() || !hostedIncluded || !hostedConfigured}
            onClick={() =>
              void run("Benny is making something for you…", async () => {
                let references = frames;
                if (doc.kind === "video" && source && !references.length)
                  references = (await videoReferenceFrames(source)).frames;
                if (doc.kind === "thumbnail" && source)
                  references = [await imageReferenceFrame(source)];
                const next = await generateCreativeArtifact({
                  data: { brief, document: doc, frames: references },
                });
                update(next);
                setNotice("Your draft is ready. Review the canvas and save when it feels right.");
              })
            }
          >
            <Sparkles size={15} />
            Create with Benny
          </button>
          {!hostedIncluded && (
            <p className="studio-help">
              Hosted creation is part of Creator Plus. Your own Claude can use all these studio
              tools on Creator.
            </p>
          )}
          {hostedIncluded && !hostedConfigured && (
            <p className="studio-help">
              Hosted creation is currently unavailable. Your own Claude and manual editing are
              ready.
            </p>
          )}
          <div className="creative-own-ai">
            <p className="studio-eyebrow">BRING YOUR OWN CLAUDE</p>
            <p>
              Your Claude can read this project, use Bento's templates, and send edits back here.
            </p>
            <button
              className="studio-button studio-button-light"
              onClick={() => void run("Copying…", copyClaude)}
            >
              <Copy size={14} />
              Copy prompt for Claude
            </button>
            <Link to="/mcp" className="studio-text-button">
              Connect your Claude <ArrowUpRight size={13} />
            </Link>
            <small>Copying the prompt saves your latest changes first.</small>
          </div>
        </aside>
        <div className="studio-working-panel creative-canvas-panel">
          {doc.kind === "video" && (
            <label className="studio-file-label studio-button studio-button-light">
              <Upload size={15} />
              {doc.sourceKey ? "Replace footage" : "Add your footage"}
              <input
                aria-label="Choose video footage"
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                disabled={Boolean(pending)}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file)
                    void run("Preparing your footage…", async () => {
                      if (file.size > 256 * 1024 * 1024)
                        throw new Error("Choose a video under 256 MB.");
                      const details = await videoReferenceFrames(file);
                      const uploaded = await uploadFileResult(file, "video");
                      uploadedSource.current = {
                        key: uploaded.key,
                        blob: file,
                        frames: details.frames,
                      };
                      update({
                        ...doc,
                        sourceKey: uploaded.key,
                        sourceDuration: details.duration,
                        clips: [{ start: 0, end: Math.min(300, details.duration) }],
                        captions: [],
                      });
                    });
                }}
              />
            </label>
          )}
          {doc.kind === "video" ? (
            <CreativeVideoCanvas
              document={doc}
              sourceUrl={sourceUrl}
              onChange={update}
              disabled={Boolean(pending)}
            />
          ) : (
            <>
              <div className="creative-image-stage">
                <div
                  className={`creative-image-paper ${doc.kind === "thumbnail" && doc.format === "landscape" ? "is-landscape" : ""}`}
                  dangerouslySetInnerHTML={{
                    __html: creativeImageSvg(doc, active, imageData || undefined),
                  }}
                />
              </div>
              {doc.kind === "carousel" && (
                <>
                  <div className="studio-slide-pager">
                    <button
                      aria-label="Previous slide"
                      disabled={active === 0}
                      onClick={() => setSelected(active - 1)}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span>
                      Slide {active + 1} of {doc.slides.length}
                    </span>
                    <button
                      aria-label="Next slide"
                      disabled={active === doc.slides.length - 1}
                      onClick={() => setSelected(active + 1)}
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                  <nav className="studio-slide-strip" aria-label="Choose a carousel slide">
                    {doc.slides.map((slide, index) => (
                      <button
                        key={index}
                        aria-label={`Select slide ${index + 1}`}
                        aria-pressed={active === index}
                        className={index === 0 ? "is-cover" : ""}
                        onClick={() => setSelected(index)}
                      >
                        <span>{String(index + 1).padStart(2, "0")}</span>
                        <strong>{slide.heading}</strong>
                      </button>
                    ))}
                  </nav>
                  <div className="creative-field-pair">
                    <label className="studio-field-label">
                      Heading
                      <textarea
                        aria-label={`Slide ${active + 1} heading`}
                        className="studio-textarea"
                        rows={3}
                        maxLength={90}
                        value={doc.slides[active].heading}
                        onChange={(e) => setSlide({ heading: e.target.value })}
                      />
                    </label>
                    <label className="studio-field-label">
                      Your story
                      <textarea
                        aria-label={`Slide ${active + 1} body`}
                        className="studio-textarea"
                        rows={3}
                        maxLength={360}
                        value={doc.slides[active].body}
                        onChange={(e) => setSlide({ body: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="studio-export-row">
                    <button
                      className="studio-text-button"
                      disabled={doc.slides.length >= 10}
                      onClick={() => {
                        update({
                          ...doc,
                          slides: [
                            ...doc.slides.slice(0, -1),
                            {
                              heading: "Another little idea.",
                              body: "Give this idea a little room to grow.",
                            },
                            doc.slides.at(-1)!,
                          ],
                        });
                        setSelected(doc.slides.length - 1);
                      }}
                    >
                      <Plus size={14} />
                      Add slide
                    </button>
                    <button
                      className="studio-text-button"
                      disabled={doc.slides.length <= 2}
                      onClick={() =>
                        update({ ...doc, slides: doc.slides.filter((_, i) => i !== active) })
                      }
                    >
                      <Trash2 size={14} />
                      Remove this slide
                    </button>
                  </div>
                </>
              )}
              {doc.kind === "thumbnail" && (
                <>
                  <div className="creative-field-pair">
                    <label className="studio-field-label">
                      Headline
                      <textarea
                        className="studio-textarea"
                        rows={2}
                        maxLength={100}
                        value={doc.headline}
                        onChange={(e) => update({ ...doc, headline: e.target.value })}
                      />
                    </label>
                    <label className="studio-field-label">
                      Small heading
                      <input
                        className="studio-input"
                        maxLength={45}
                        value={doc.eyebrow}
                        onChange={(e) => update({ ...doc, eyebrow: e.target.value })}
                      />
                    </label>
                    <label className="studio-field-label">
                      Format
                      <select
                        className="studio-input"
                        value={doc.format}
                        onChange={(e) =>
                          update({ ...doc, format: e.target.value as "landscape" | "portrait" })
                        }
                      >
                        <option value="landscape">YouTube · 16:9</option>
                        <option value="portrait">Reel cover · 9:16</option>
                      </select>
                    </label>
                    <label className="studio-field-label">
                      Layout
                      <select
                        className="studio-input"
                        value={doc.layout}
                        onChange={(e) =>
                          update({
                            ...doc,
                            layout: e.target.value as "editorial" | "bold" | "minimal",
                          })
                        }
                      >
                        <option value="editorial">Editorial</option>
                        <option value="bold">Bold statement</option>
                        <option value="minimal">Quiet & minimal</option>
                      </select>
                    </label>
                  </div>
                  <label className="studio-file-label studio-button studio-button-light">
                    <ImagePlus size={15} />
                    {doc.imageKey ? "Replace photo" : "Add your photo"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={Boolean(pending)}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          void run("Adding your photo…", async () => {
                            if (file.size > 8 * 1024 * 1024)
                              throw new Error("Choose a photo under 8 MB.");
                            const frame = await imageReferenceFrame(file);
                            const uploaded = await uploadFileResult(file, "image");
                            uploadedSource.current = {
                              key: uploaded.key,
                              blob: file,
                              frames: [frame],
                            };
                            setImageData(`data:${frame.mimeType};base64,${frame.base64}`);
                            setSource(file);
                            update({ ...doc, imageKey: uploaded.key });
                          });
                      }}
                    />
                  </label>
                  {doc.imageKey && (
                    <button
                      className="studio-text-button"
                      onClick={() => update({ ...doc, imageKey: null })}
                    >
                      Remove photo
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </fieldset>
      {project.outputs.length > 0 && project.outputRevision === project.revision && (
        <section className="creative-output-shelf">
          <div className="studio-section-label">
            <h2>Ready to take into the world.</h2>
            <span>REVISION {project.revision} EXPORTS</span>
          </div>
          <div>
            {project.outputs.map((output, index) => (
              <a
                key={output.key}
                href={output.url}
                target="_blank"
                rel="noreferrer"
                className="studio-button studio-button-light"
              >
                <Download size={14} />
                {doc.kind === "carousel" ? `Slide ${index + 1}` : output.name}
              </a>
            ))}
          </div>
          <p className="studio-help">
            Exported files stay attached to this revision. Publishing is a separate step.
          </p>
        </section>
      )}
    </section>
  );
}

function CreativeVideoCanvas({
  document: doc,
  sourceUrl,
  onChange,
  disabled,
}: {
  document: CreativeVideoDocument;
  sourceUrl: string;
  onChange: (doc: CreativeDocument) => void;
  disabled: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [clip, setClip] = useState(0),
    [time, setTime] = useState(0);
  const selected = Math.min(clip, doc.clips.length - 1);
  const caption = doc.captions.find((c) => c.start <= time && c.end > time);
  const editClip = (index: number, patch: { start?: number; end?: number }) =>
    onChange({ ...doc, clips: doc.clips.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  return (
    <>
      <div className={`creative-video-stage is-${doc.format}`}>
        {sourceUrl ? (
          <>
            <video
              ref={video}
              src={sourceUrl}
              controls
              playsInline
              onLoadedMetadata={(e) => {
                e.currentTarget.currentTime = doc.clips[0].start;
                setClip(0);
              }}
              onPlay={(e) => {
                if (e.currentTarget.currentTime >= doc.clips[selected].end)
                  e.currentTarget.currentTime = doc.clips[selected].start;
              }}
              muted={doc.muted}
              onTimeUpdate={(e) => {
                const current = e.currentTarget;
                setTime(
                  doc.clips.slice(0, selected).reduce((sum, c) => sum + c.end - c.start, 0) +
                    Math.max(0, current.currentTime - doc.clips[selected].start),
                );
                if (current.currentTime >= doc.clips[selected].end) {
                  if (selected + 1 < doc.clips.length) {
                    setClip(selected + 1);
                    current.currentTime = doc.clips[selected + 1].start;
                  } else current.pause();
                }
              }}
            />
            {caption && (
              <span
                className="creative-caption-preview"
                style={{
                  color: doc.style.foreground,
                  background: doc.style.background + "eb",
                  fontFamily:
                    doc.style.typography === "editorial"
                      ? '"Instrument Serif",Georgia,serif'
                      : "Inter,sans-serif",
                  fontWeight: doc.style.typography === "bold" ? 700 : 500,
                }}
              >
                {caption.text}
              </span>
            )}
          </>
        ) : (
          <div className="creative-footage-empty">
            <Scissors size={34} />
            <h2>A few moments. A whole story.</h2>
            <p>Add footage to preview, cut and caption your next video.</p>
          </div>
        )}
      </div>
      <div className="creative-video-timeline">
        {doc.clips.map((c, index) => (
          <button
            key={index}
            aria-label={`Preview cut ${index + 1}`}
            aria-pressed={selected === index}
            style={{ flexGrow: Math.max(0.1, c.end - c.start) }}
            onClick={() => {
              setClip(index);
              if (video.current) {
                video.current.currentTime = c.start;
                void video.current.play();
              }
            }}
          >
            <Scissors size={12} />
            <strong>{index + 1}</strong>
            <span>{(c.end - c.start).toFixed(1)}s</span>
          </button>
        ))}
      </div>
      <div className="studio-section-label">
        <h2>Your cuts</h2>
        <span>{creativeDuration(doc).toFixed(1)}s FINISHED VIDEO</span>
      </div>
      <div className="creative-cuts-list">
        {doc.clips.map((c, index) => (
          <div key={index}>
            <span>{String(index + 1).padStart(2, "0")}</span>
            <label className="studio-field-label">
              Start
              <input
                aria-label={`Cut ${index + 1} start`}
                className="studio-input"
                type="number"
                step="0.1"
                min="0"
                value={c.start}
                disabled={disabled}
                onChange={(e) => editClip(index, { start: Number(e.target.value) })}
              />
            </label>
            <label className="studio-field-label">
              End
              <input
                aria-label={`Cut ${index + 1} end`}
                className="studio-input"
                type="number"
                step="0.1"
                min="0"
                max={doc.sourceDuration || 3600}
                value={c.end}
                disabled={disabled}
                onChange={(e) => editClip(index, { end: Number(e.target.value) })}
              />
            </label>
            <button
              className="studio-text-button"
              aria-label={`Remove cut ${index + 1}`}
              disabled={disabled || doc.clips.length === 1}
              onClick={() => onChange({ ...doc, clips: doc.clips.filter((_, i) => i !== index) })}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
      </div>
      <div className="studio-export-row">
        <button
          className="studio-text-button"
          disabled={disabled || doc.clips.length >= 24 || !doc.sourceDuration}
          onClick={() =>
            onChange({
              ...doc,
              clips: [...doc.clips, { start: 0, end: Math.min(5, doc.sourceDuration || 5) }],
            })
          }
        >
          <Plus size={14} />
          Add a cut
        </button>
        <label className="creative-checkbox">
          <input
            type="checkbox"
            checked={doc.muted}
            disabled={disabled}
            onChange={(e) => onChange({ ...doc, muted: e.target.checked })}
          />
          Mute source audio
        </label>
        <label className="studio-field-label">
          Format
          <select
            className="studio-input"
            value={doc.format}
            disabled={disabled}
            onChange={(e) =>
              onChange({ ...doc, format: e.target.value as CreativeVideoDocument["format"] })
            }
          >
            <option value="original">Original</option>
            <option value="portrait">9:16 portrait</option>
            <option value="landscape">16:9 landscape</option>
            <option value="square">1:1 square</option>
          </select>
        </label>
      </div>
      <details className="creative-captions">
        <summary>
          Captions & transcript <span>{doc.captions.length} captions</span>
        </summary>
        <p className="studio-help">
          Caption times follow the finished edit, after cuts. A transcript helps Claude keep words
          accurate.
        </p>
        {doc.captions.map((c, index) => (
          <div className="creative-caption-row" key={index}>
            <input
              aria-label={`Caption ${index + 1} start`}
              className="studio-input"
              type="number"
              step="0.1"
              value={c.start}
              onChange={(e) =>
                onChange({
                  ...doc,
                  captions: doc.captions.map((x, i) =>
                    i === index ? { ...x, start: Number(e.target.value) } : x,
                  ),
                })
              }
            />
            <input
              aria-label={`Caption ${index + 1} end`}
              className="studio-input"
              type="number"
              step="0.1"
              value={c.end}
              onChange={(e) =>
                onChange({
                  ...doc,
                  captions: doc.captions.map((x, i) =>
                    i === index ? { ...x, end: Number(e.target.value) } : x,
                  ),
                })
              }
            />
            <input
              aria-label={`Caption ${index + 1} text`}
              className="studio-input"
              maxLength={120}
              value={c.text}
              onChange={(e) =>
                onChange({
                  ...doc,
                  captions: doc.captions.map((x, i) =>
                    i === index ? { ...x, text: e.target.value } : x,
                  ),
                })
              }
            />
            <button
              aria-label={`Remove caption ${index + 1}`}
              onClick={() =>
                onChange({ ...doc, captions: doc.captions.filter((_, i) => i !== index) })
              }
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <button
          className="studio-text-button"
          disabled={
            doc.captions.length >= 80 || (doc.captions.at(-1)?.end || 0) >= creativeDuration(doc)
          }
          onClick={() => {
            const start = doc.captions.at(-1)?.end || 0;
            onChange({
              ...doc,
              captions: [
                ...doc.captions,
                {
                  start,
                  end: Math.min(creativeDuration(doc), start + 2),
                  text: "Your words, right here.",
                },
              ],
            });
          }}
        >
          <Plus size={14} />
          Add a caption
        </button>
        <label className="studio-field-label">
          Transcript
          <textarea
            className="studio-textarea"
            rows={5}
            maxLength={16000}
            value={doc.transcript}
            onChange={(e) => onChange({ ...doc, transcript: e.target.value })}
            placeholder="Paste the actual spoken words, ideally with source timestamps."
          />
        </label>
      </details>
    </>
  );
}

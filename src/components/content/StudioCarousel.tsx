import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Pencil } from "lucide-react";
import { CarouselSlideCanvas } from "./ContentCarouselDraft";
import { downloadStudioBlob, starterCarousel } from "@/lib/creative-studio-ui";
import { carouselCopyIssues, type CarouselSlide } from "@/lib/content-carousel";
import { renderCarouselImage } from "@/lib/content-carousel-export";

export function StudioCarousel({ count }: { count: number }) {
  const [edits, setEdits] = useState<Record<number, CarouselSlide>>({});
  const slides = starterCarousel(count).map((slide, index) => edits[index] || slide);
  const [selection, setSelection] = useState(0);
  const selected = Math.min(selection, count - 1);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const exportNodes = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  const issues = carouselCopyIssues(slides);
  useEffect(() => {
    const node = preview.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setScale(node.clientWidth / 1080));
    observer.observe(node);
    setScale(node.clientWidth / 1080);
    return () => observer.disconnect();
  }, []);
  const updateSlide = (patch: Partial<CarouselSlide>) => {
    setEdits((previous) => ({ ...previous, [selected]: { ...slides[selected], ...patch } }));
    setError("");
  };
  return (
    <section className="studio-working-panel" aria-label="Carousel editor">
      <div className="studio-panel-heading">
        <div>
          <h2>Your carousel canvas</h2>
          <p>Editable starter layout · 1080 × 1350</p>
        </div>
        <button
          className="studio-button studio-button-light"
          aria-pressed={editing}
          onClick={() => setEditing(!editing)}
        >
          {editing ? <Download size={14} /> : <Pencil size={14} />}
          {editing ? "Preview & export" : "Edit slides"}
        </button>
      </div>
      <div className={`studio-slide-workbench ${editing ? "is-editing" : ""}`}>
        <div className="studio-slide-stage">
          <div className="studio-slide-paper" ref={preview}>
            <div style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}>
              <CarouselSlideCanvas slide={slides[selected]} index={selected} count={count} />
            </div>
          </div>
          <div className="studio-slide-pager">
            <button
              aria-label="Previous slide"
              disabled={selected === 0}
              onClick={() => setSelection(selected - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span aria-live="polite">
              Slide {selected + 1} of {count}
            </span>
            <button
              aria-label="Next slide"
              disabled={selected === count - 1}
              onClick={() => setSelection(selected + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        {editing && (
          <aside className="studio-slide-inspector" aria-label={`Edit slide ${selected + 1}`}>
            <p className="studio-eyebrow">MAKE EVERY WORD COUNT</p>
            <label className="studio-field-label">
              Heading
              <textarea
                className="studio-textarea"
                aria-label={`Slide ${selected + 1} heading`}
                rows={3}
                value={slides[selected].heading}
                onChange={(event) => updateSlide({ heading: event.target.value })}
              />
            </label>
            <label className="studio-field-label">
              Your story
              <textarea
                className="studio-textarea"
                aria-label={`Slide ${selected + 1} body`}
                rows={6}
                value={slides[selected].body}
                onChange={(event) => updateSlide({ body: event.target.value })}
              />
            </label>
            <p className="studio-help">
              Keep one idea on each slide. Your preview updates as you write.
            </p>
          </aside>
        )}
      </div>
      <nav className="studio-slide-strip" aria-label="Choose a carousel slide">
        {slides.map((slide, index) => (
          <button
            key={index}
            className={index === 0 ? "is-cover" : ""}
            aria-label={`Select slide ${index + 1}`}
            aria-pressed={selected === index}
            onClick={() => setSelection(index)}
          >
            <span>{String(index + 1).padStart(2, "0")}</span>
            <strong>{slide.heading}</strong>
          </button>
        ))}
      </nav>
      <div className="studio-export-row">
        <p className="studio-help">{count} slides · JPG images in a ZIP</p>
        <button
          className="studio-button"
          disabled={pending || issues.length > 0}
          onClick={async () => {
            setPending(true);
            setError("");
            try {
              const nodes = Array.from(
                exportNodes.current?.querySelectorAll<HTMLElement>("[data-carousel-slide]") || [],
              );
              if (nodes.length !== count)
                throw new Error("Wait for all slides to load before exporting.");
              const { zipSync } = await import("fflate");
              const files: Record<string, Uint8Array> = {};
              for (const [index, node] of nodes.entries())
                files[`slide-${String(index + 1).padStart(2, "0")}.jpg`] = new Uint8Array(
                  await (await renderCarouselImage(node)).arrayBuffer(),
                );
              downloadStudioBlob(
                new Blob([new Uint8Array(zipSync(files, { level: 0 })).buffer], {
                  type: "application/zip",
                }),
                "bento-carousel.zip",
              );
            } catch (cause) {
              setError(
                cause instanceof Error ? cause.message : "The slides could not be exported.",
              );
            } finally {
              setPending(false);
            }
          }}
        >
          <Download size={15} />
          {pending ? "Exporting…" : "Export images"}
        </button>
      </div>
      {[...issues, ...(error ? [error] : [])].map((issue) => (
        <p role="alert" className="studio-error" key={issue}>
          {issue}
        </p>
      ))}
      <p className="studio-help">
        Edits stay in this open editor. Export your slides before leaving.
      </p>
      <div ref={exportNodes} className="studio-export-canvases" aria-hidden="true">
        {slides.map((slide, index) => (
          <CarouselSlideCanvas key={index} slide={slide} index={index} count={count} />
        ))}
      </div>
    </section>
  );
}

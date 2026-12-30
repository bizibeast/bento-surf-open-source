import { useEffect, useRef, useState } from "react";
import { Download, ImagePlus, Type } from "lucide-react";
import { downloadStudioBlob } from "@/lib/creative-studio-ui";

export function StudioThumbnail() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [headline, setHeadline] = useState("Small changes.\nBig difference.");
  const [eyebrow, setEyebrow] = useState("A FRESH PERSPECTIVE");
  const [format, setFormat] = useState<"landscape" | "portrait">("landscape");
  const [layout, setLayout] = useState<"editorial" | "bold" | "minimal">("editorial");
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    const url = photo ? URL.createObjectURL(photo) : null;
    setReady(false);
    async function paint() {
      await document.fonts?.ready;
      const image = url ? new window.Image() : null;
      if (image && url) {
        image.src = url;
        await image.decode();
      }
      if (!alive || !canvas.current) return;
      const el = canvas.current;
      const ctx = el.getContext("2d");
      if (!ctx) throw new Error("Your browser could not open the thumbnail canvas.");
      const w = format === "landscape" ? 1280 : 1080;
      const h = format === "landscape" ? 720 : 1920;
      el.width = w;
      el.height = h;
      ctx.fillStyle = layout === "minimal" ? "#f7f4ed" : "#31577f";
      ctx.fillRect(0, 0, w, h);
      if (image) {
        const scale = Math.max(w / image.width, h / image.height);
        ctx.drawImage(
          image,
          (w - image.width * scale) / 2,
          (h - image.height * scale) / 2,
          image.width * scale,
          image.height * scale,
        );
        const fade = ctx.createLinearGradient(0, 0, w, h);
        fade.addColorStop(0, "rgba(15,24,42,.72)");
        fade.addColorStop(1, "rgba(15,24,42,.38)");
        ctx.fillStyle = fade;
        ctx.fillRect(0, 0, w, h);
      } else if (layout !== "minimal") {
        ctx.fillStyle = "#ffffff0c";
        ctx.beginPath();
        ctx.arc(w * 0.9, h * 0.35, w * 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff25";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(w * 0.9, h * 0.35, w * 0.32, 0, Math.PI * 2);
        ctx.stroke();
      }
      const padding = w * 0.075;
      const dark = !image && layout === "minimal";
      ctx.fillStyle = dark ? "#31577f" : "#e1ecf5";
      ctx.font = `500 ${w * 0.021}px Inter, sans-serif`;
      ctx.fillText(
        eyebrow.toUpperCase(),
        padding,
        format === "landscape" ? 100 : 210,
        w - padding * 2,
      );
      const lines: string[] = [];
      let fontSize = layout === "bold" ? w * 0.088 : w * 0.09;
      const font = (size: number) =>
        `${layout === "bold" ? "750" : "400"} ${size}px ${layout === "editorial" ? '"Instrument Serif", Georgia, serif' : "Inter, sans-serif"}`;
      const wrap = () => {
        lines.length = 0;
        ctx.font = font(fontSize);
        for (const paragraph of headline.split("\n")) {
          let line = "";
          for (const word of paragraph.split(/\s+/)) {
            if (ctx.measureText(line ? `${line} ${word}` : word).width > w - padding * 2 && line) {
              lines.push(line);
              line = word;
            } else {
              line = line ? `${line} ${word}` : word;
            }
          }
          lines.push(line);
        }
      };
      wrap();
      while (
        (lines.length * fontSize * 1.12 > h * 0.55 ||
          lines.some((line) => ctx.measureText(line).width > w - padding * 2)) &&
        fontSize > 24
      ) {
        fontSize -= 2;
        wrap();
      }
      ctx.fillStyle = dark ? "#17213a" : "#ffffff";
      ctx.textBaseline = "top";
      const top = (h - lines.length * fontSize * 1.12) / 2 + 25;
      lines.forEach((line, index) => ctx.fillText(line, padding, top + index * fontSize * 1.12));
      ctx.fillStyle = dark ? "#31577f" : "#e1ecf5";
      ctx.fillRect(padding, h - padding, 60, 3);
      setReady(true);
    }
    void paint().catch((e) => {
      if (alive) setError(e instanceof Error ? e.message : "The image could not load.");
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [headline, eyebrow, format, layout, photo]);
  return (
    <section className="studio-working-panel" aria-label="Thumbnail editor">
      <div className="studio-panel-heading">
        <div>
          <h2>Your first impression</h2>
          <p>Live preview · {format === "landscape" ? "1280 × 720" : "1080 × 1920"}</p>
        </div>
        <Type size={18} />
      </div>
      <div className={`studio-thumbnail-preview ${format === "portrait" ? "is-portrait" : ""}`}>
        <canvas ref={canvas} aria-label={`Thumbnail preview: ${headline}`} />
      </div>
      <div className="studio-thumbnail-fields">
        <label className="studio-field-label">
          Headline
          <textarea
            className="studio-textarea"
            rows={2}
            maxLength={100}
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
          />
        </label>
        <label className="studio-field-label">
          Small heading
          <input
            className="studio-input"
            maxLength={45}
            value={eyebrow}
            onChange={(e) => setEyebrow(e.target.value)}
          />
        </label>
        <label className="studio-field-label">
          Format
          <select
            className="studio-input"
            value={format}
            onChange={(e) => setFormat(e.target.value as typeof format)}
          >
            <option value="landscape">YouTube · 16:9</option>
            <option value="portrait">Reel cover · 9:16</option>
          </select>
        </label>
        <label className="studio-field-label">
          Layout
          <select
            className="studio-input"
            value={layout}
            onChange={(e) => setLayout(e.target.value as typeof layout)}
          >
            <option value="editorial">Editorial</option>
            <option value="bold">Bold statement</option>
            <option value="minimal">Quiet & minimal</option>
          </select>
        </label>
      </div>
      <div className="studio-export-row">
        <label className="studio-button studio-button-light studio-file-label">
          <ImagePlus size={15} />
          {photo ? "Replace photo" : "Add your photo"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (
                file.size > 20 * 1024 * 1024 ||
                !["image/jpeg", "image/png", "image/webp"].includes(file.type)
              ) {
                setError("Choose a JPG, PNG, or WebP up to 20 MB.");
                return;
              }
              setError("");
              setPhoto(file);
            }}
          />
        </label>
        {photo && (
          <button
            className="studio-text-button"
            onClick={() => {
              setPhoto(null);
              setError("");
            }}
          >
            Remove photo
          </button>
        )}
        <button
          className="studio-button"
          disabled={!ready || !headline.trim()}
          onClick={() =>
            canvas.current?.toBlob((blob) => {
              if (blob) downloadStudioBlob(blob, "bento-thumbnail.png");
              else setError("The thumbnail could not be exported.");
            }, "image/png")
          }
        >
          <Download size={15} />
          Export PNG
        </button>
      </div>
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      <p className="studio-help">
        Your photo stays in this browser. Export your cover before leaving the studio.
      </p>
    </section>
  );
}

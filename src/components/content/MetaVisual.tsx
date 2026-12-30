import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Play, Layers } from "lucide-react";
import { sourcePostEmbed, type ContentSourceMedia } from "@/lib/content-source-media";

type Props = {
  url: string;
  label: string;
  assets: ContentSourceMedia[];
  poster?: string | null;
  kind?: string | null;
  platform: string;
};
export function MetaVisual({ url, label, assets, poster, kind, platform }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const current = assets[index] || assets[0];
  const isVideo = current?.type === "video" || (!current && kind === "video");
  const fallback = sourcePostEmbed(url);
  const alt = label.slice(0, 120);
  useEffect(() => {
    if (!container.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setNear(true);
        else if (video.current && !video.current.paused) video.current.pause();
      },
      { rootMargin: "200px" },
    );
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  function changeSlide(next: number) {
    setIndex(next);
    setPlaying(false);
    setFailed(null);
    setExpanded(false);
  }
  if (!current && platform === "Threads" && !poster && (!kind || kind === "text")) return null;
  const unavailable = !current || failed === current.url;
  return (
    <div
      ref={container}
      onTouchStart={(e) => {
        const point = e.touches[0];
        touch.current =
          assets.length > 1 && e.touches.length === 1 && !playing
            ? { x: point.clientX, y: point.clientY }
            : null;
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        const point = e.changedTouches[0];
        if (!start || !point || playing) return;
        const dx = point.clientX - start.x;
        if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(point.clientY - start.y) * 1.5) return;
        const next = index + (dx < 0 ? 1 : -1);
        if (next >= 0 && next < assets.length) changeSlide(next);
      }}
      className="discover-visual"
      data-playing={playing}
      data-video={isVideo}
      data-expanded={expanded}
    >
      {near &&
        (!unavailable && isVideo ? (
          <video
            key={current.url}
            ref={video}
            src={current.url}
            poster={current.thumbnailUrl || poster || undefined}
            controls
            playsInline
            preload="metadata"
            aria-label={"Play " + alt}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() => setFailed(current.url)}
          />
        ) : !unavailable ? (
          <img
            key={current.url}
            loading="lazy"
            alt={alt}
            src={current.url}
            referrerPolicy="no-referrer"
            onError={() => setFailed(current.url)}
          />
        ) : fallback ? (
          <iframe
            title={"Original post: " + alt}
            src={fallback.url}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <a href={url} target="_blank" rel="noopener noreferrer">
            View on {platform} <ArrowUpRight />
          </a>
        ))}
      {!unavailable && isVideo && !playing && near && (
        <button
          type="button"
          className="discover-visual-play"
          aria-label="Play video"
          onClick={() => {
            void video.current?.play().catch(() => setPlaying(false));
          }}
        >
          <Play fill="currentColor" size={21} />
        </button>
      )}
      {!unavailable && !playing && (
        <span className="discover-visual-format">
          {assets.length > 1 ? (
            <>
              <Layers size={13} />
              {index + 1} / {assets.length}
            </>
          ) : isVideo ? (
            <>
              <Play size={12} fill="currentColor" />
              {platform === "Instagram" ? "Reel" : "Video"}
            </>
          ) : (
            "Photo"
          )}
        </span>
      )}
      {!unavailable && !isVideo && (
        <button
          className="discover-visual-expand"
          type="button"
          aria-pressed={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Crop" : "Fit"}
        </button>
      )}
      {assets.length > 1 && (
        <>
          {index > 0 && (
            <button
              type="button"
              aria-label="Previous slide"
              className="discover-visual-prev"
              onClick={() => changeSlide(index - 1)}
            >
              <ChevronLeft size={19} />
            </button>
          )}
          {index < assets.length - 1 && (
            <button
              type="button"
              aria-label="Next slide"
              className="discover-visual-next"
              onClick={() => changeSlide(index + 1)}
            >
              <ChevronRight size={19} />
            </button>
          )}
        </>
      )}
    </div>
  );
}

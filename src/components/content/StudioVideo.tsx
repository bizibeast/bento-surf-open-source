import { useEffect, useRef, useState } from "react";
import { Download, Film, Image, Scissors, Upload, Volume2, VolumeX } from "lucide-react";
import { downloadStudioBlob, validateVideoEdit } from "@/lib/creative-studio-ui";

const time = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export function StudioVideo() {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  const choose = (selected?: File) => {
    if (!selected) return;
    if (
      !["video/mp4", "video/webm", "video/quicktime"].includes(selected.type) ||
      selected.size > 256 * 1024 * 1024 ||
      !selected.size
    ) {
      setError("Choose an MP4, WebM, or MOV up to 256 MB.");
      return;
    }
    setFile(selected);
    setDuration(0);
    setStart(0);
    setEnd(0);
    setError("");
  };
  return (
    <section className="studio-working-panel" aria-label="Video editor">
      <div className="studio-panel-heading">
        <div>
          <h2>{file?.name || "Your editing room"}</h2>
          <p>
            {file
              ? "Local preview · Your original stays untouched"
              : "Start with your footage. Find the moments that matter."}
          </p>
        </div>
        <Film size={18} />
      </div>
      {url ? (
        <div className="studio-video-preview">
          <video
            ref={video}
            src={url}
            controls
            muted={muted}
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (!Number.isFinite(d) || d <= 0) {
                setError("This file has no readable duration. Try another export.");
                return;
              }
              setDuration(d);
              setEnd(d);
            }}
            onError={() => setError("This video cannot be previewed. Try an H.264 MP4.")}
            onTimeUpdate={(e) => {
              if (end > 0 && e.currentTarget.currentTime >= end) {
                e.currentTarget.pause();
                e.currentTarget.currentTime = start;
              }
            }}
          />
        </div>
      ) : (
        <label className="studio-video-drop">
          <span className="studio-drop-icon">
            <Upload size={26} />
          </span>
          <h3>Drop into your next story.</h3>
          <p>Choose a video to start editing</p>
          <span className="studio-button studio-button-light">
            Choose footage <ArrowUpload />
          </span>
          <small>MP4, MOV, WebM · Up to 256 MB</small>
          <input
            aria-label="Choose video footage"
            type="file"
            accept="video/mp4,video/webm,video/quicktime"
            onChange={(e) => choose(e.target.files?.[0])}
          />
        </label>
      )}
      {file && (
        <>
          <div className="studio-timeline" aria-label="Selected video range">
            <div className="studio-timeline-labels">
              <span>{time(start)}</span>
              <span>{time(Math.max(0, end - start))} selected</span>
              <span>{time(end)}</span>
            </div>
            <div className="studio-timeline-track">
              <div
                style={{
                  left: `${duration ? (start / duration) * 100 : 0}%`,
                  width: `${duration ? ((end - start) / duration) * 100 : 100}%`,
                }}
              >
                <Scissors size={14} />
                <span>{file.name}</span>
              </div>
            </div>
          </div>
          <div className="studio-trim-controls">
            <label className="studio-field-label">
              Start (seconds)
              <input
                className="studio-input"
                type="number"
                step="0.1"
                min={0}
                max={Math.max(0, end - 0.1)}
                value={start}
                disabled={progress !== null}
                onChange={(e) => {
                  const next = Math.min(
                    Math.max(0, Number(e.target.value)),
                    Math.max(0, end - 0.1),
                  );
                  setStart(next);
                  if (video.current) video.current.currentTime = next;
                }}
              />
            </label>
            <label className="studio-field-label">
              End (seconds)
              <input
                className="studio-input"
                type="number"
                step="0.1"
                min={start + 0.1}
                max={duration}
                value={Math.round(end * 100) / 100}
                disabled={progress !== null}
                onChange={(e) =>
                  setEnd(Math.max(start + 0.1, Math.min(duration, Number(e.target.value))))
                }
              />
            </label>
            <button
              className="studio-button studio-button-light"
              disabled={progress !== null}
              aria-pressed={muted}
              onClick={() => setMuted(!muted)}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              {muted ? "Sound off" : "Sound on"}
            </button>
          </div>
          <div className="studio-export-row">
            <label className="studio-file-label studio-button studio-button-light">
              <Upload size={14} />
              Replace video
              <input
                aria-label="Replace video"
                disabled={progress !== null}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                onChange={(e) => choose(e.target.files?.[0])}
              />
            </label>
            <button
              className="studio-button studio-button-light"
              disabled={!duration || progress !== null}
              onClick={() => {
                const v = video.current;
                if (!v) return;
                const canvas = document.createElement("canvas");
                canvas.width = v.videoWidth;
                canvas.height = v.videoHeight;
                canvas.getContext("2d")?.drawImage(v, 0, 0);
                canvas.toBlob((blob) => {
                  if (blob) downloadStudioBlob(blob, "bento-video-frame.png");
                }, "image/png");
              }}
            >
              <Image size={14} />
              Save cover frame
            </button>
            <button
              className="studio-button"
              disabled={!duration || progress !== null}
              onClick={async () => {
                setError("");
                const controller = new AbortController();
                job.current = controller;
                try {
                  validateVideoEdit({ start, end, muted }, duration);
                  setProgress(0);
                  const { exportStudioVideo } = await import("@/lib/studio-video-export");
                  const blob = await exportStudioVideo(
                    file,
                    { start, end, muted },
                    { signal: controller.signal, onProgress: setProgress },
                  );
                  if (!controller.signal.aborted) downloadStudioBlob(blob, "bento-edit.mp4");
                } catch (e) {
                  if (!controller.signal.aborted)
                    setError(e instanceof Error ? e.message : "Export failed.");
                } finally {
                  if (job.current === controller) {
                    setProgress(null);
                    job.current = null;
                  }
                }
              }}
            >
              <Download size={15} />
              {progress === null ? "Export MP4" : `Exporting ${Math.round(progress * 100)}%`}
            </button>
            {progress !== null && (
              <button className="studio-text-button" onClick={() => job.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      <p className="studio-help">
        Trim and audio edits export in your browser. For a story or shot list, share your brief with
        Benny. Local footage is not automatically sent to the agent.
      </p>
    </section>
  );
}
function ArrowUpload() {
  return <Upload size={14} />;
}

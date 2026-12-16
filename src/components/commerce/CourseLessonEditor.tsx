import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArrowDown, ArrowUp, Film, Loader2, Upload, X } from "lucide-react";
import { isCourseVideoType, type CommerceLesson } from "@/lib/commerce";
import { uploadFileResult } from "@/lib/upload";

const accept = ".mp4,.webm,video/mp4,video/webm";
const inputClass =
  "w-full min-w-0 rounded-2xl border border-black/[0.07] bg-white px-4 py-3 text-sm outline-none focus:border-amber-500";

export function CourseLessonEditor({
  lessons,
  onChange,
  onBusyChange,
}: {
  lessons: CommerceLesson[];
  onChange: (change: (current: CommerceLesson[]) => CommerceLesson[]) => void;
  onBusyChange: (value: boolean) => void;
}) {
  const controller = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  useEffect(
    () => () => {
      controller.current?.abort();
      onBusyChange(false);
    },
    [onBusyChange],
  );

  async function upload(files: File[], replaceId?: string) {
    if (!files.length || controller.current) return;
    setError("");
    if (!replaceId && files.length + lessons.length > 200) {
      setError("A course can contain up to 200 lessons.");
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    onBusyChange(true);
    try {
      for (const file of files) {
        if (
          !/\.(mp4|webm)$/i.test(file.name) ||
          (file.type && file.type !== "application/octet-stream" && !isCourseVideoType(file.type))
        ) {
          throw new Error("Choose an MP4 or WebM video.");
        }
        setProgress(`Uploading ${file.name}…`);
        const result = await uploadFileResult(file, "product_file", {
          signal: abort.signal,
          onProgress: (value) =>
            setProgress(`Uploading ${file.name} · ${Math.round(value * 100)}%`),
        });
        abort.signal.throwIfAborted();
        const video = {
          id: crypto.randomUUID(),
          key: result.key,
          name: result.name,
          size: result.size,
          mimeType: result.mimeType,
        };
        const id = crypto.randomUUID();
        const title =
          file.name
            .replace(/\.[^.]*$/, "")
            .replace(/[_-]+/g, " ")
            .trim()
            .slice(0, 180) || "Video lesson";
        onChange((current) =>
          replaceId
            ? current.map((lesson) =>
                lesson.id === replaceId
                  ? { ...lesson, title: lesson.title || title, video, contentType: "video" }
                  : lesson,
              )
            : [...current, { id, title, video, contentType: "video" }],
        );
      }
    } catch (err) {
      if (!abort.signal.aborted)
        setError(err instanceof Error ? err.message : "Video upload failed. Try again.");
    } finally {
      if (!abort.signal.aborted) {
        setProgress("");
        onBusyChange(false);
      }
      controller.current = null;
    }
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>, replaceId?: string) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    void upload(files, replaceId);
  }
  const update = (index: number, patch: Partial<CommerceLesson>) =>
    onChange((items) => items.map((lesson, i) => (i === index ? { ...lesson, ...patch } : lesson)));
  const move = (index: number, direction: -1 | 1) => {
    onChange((items) => {
      const next = [...items];
      const destination = index + direction;
      if (destination < 0 || destination >= items.length) return items;
      [next[index], next[destination]] = [next[destination], next[index]];
      return next;
    });
  };
  return (
    <fieldset className="min-w-0 space-y-3" disabled={Boolean(progress)}>
      <label className="relative flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-amber-400 bg-amber-50 px-4 py-5 text-center text-[#7b5800] focus-within:ring-2 focus-within:ring-amber-500">
        {progress ? (
          <Loader2 className="mb-1 size-5 animate-spin" />
        ) : (
          <Upload className="mb-1 size-5" />
        )}
        <span className="max-w-full break-all text-sm font-semibold" role="status">
          {progress || "Upload lesson videos"}
        </span>
        <span className="text-xs">MP4 or WebM · One lesson per video</span>
        <input
          type="file"
          multiple
          accept={accept}
          aria-label="Upload lesson videos"
          className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={(event) => chooseFiles(event)}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {lessons.map((lesson, index) => (
        <article
          key={lesson.id}
          className="rounded-[22px] border border-black/[0.06] bg-[#f7f8fc] p-4"
        >
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 sm:flex">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#fff3c6] text-xs font-semibold text-[#7b5800]">
              {index + 1}
            </span>
            <input
              required
              value={lesson.title}
              maxLength={180}
              onChange={(event) => update(index, { title: event.target.value })}
              className={inputClass}
              aria-label={`Lesson ${index + 1} title`}
              placeholder="Lesson title"
            />
            <div className="col-span-2 flex justify-end gap-1 sm:col-span-1 sm:justify-start">
              <button
                type="button"
                onClick={() => move(index, -1)}
                disabled={index === 0}
                className="inline-flex size-9 items-center justify-center rounded-xl bg-white text-[#17213a]/55 disabled:opacity-25"
                aria-label={`Move lesson ${index + 1} up`}
              >
                <ArrowUp className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => move(index, 1)}
                disabled={index === lessons.length - 1}
                className="inline-flex size-9 items-center justify-center rounded-xl bg-white text-[#17213a]/55 disabled:opacity-25"
                aria-label={`Move lesson ${index + 1} down`}
              >
                <ArrowDown className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onChange((items) => items.filter((item) => item.id !== lesson.id))}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#17213a]/40"
                aria-label={`Remove lesson ${index + 1}`}
              >
                <X className="size-4" />
              </button>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs">
            <span className="flex min-w-0 items-center gap-2">
              <Film className="size-4 shrink-0 text-amber-700" />
              <span className="truncate">{lesson.video?.name || "No video attached"}</span>
            </span>
            <label className="relative shrink-0 cursor-pointer rounded-lg px-2 py-1.5 font-semibold text-[#7b5800] focus-within:ring-2">
              {lesson.video ? "Replace video" : "Attach video"}
              <input
                type="file"
                accept={accept}
                aria-label={`Choose video for lesson ${index + 1}`}
                className="absolute inset-0 w-full cursor-pointer opacity-0"
                onChange={(event) => chooseFiles(event, lesson.id)}
              />
            </label>
          </div>
          <details className="mt-3" open={!lesson.video || undefined}>
            <summary className="cursor-pointer text-xs font-semibold text-[#17213a]/65">
              Lesson details &amp; free preview
            </summary>
            <div className="mt-3 grid gap-3">
              <input
                type="url"
                value={lesson.url || ""}
                onChange={(event) => update(index, { url: event.target.value })}
                className={inputClass}
                aria-label="Lesson resource URL"
                placeholder={
                  lesson.video ? "Optional resource URL" : "Paste a video or resource URL"
                }
              />
              <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
                <input
                  value={lesson.moduleTitle || ""}
                  onChange={(event) => update(index, { moduleTitle: event.target.value })}
                  className={inputClass}
                  placeholder="Module name, e.g. Getting started"
                />
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl bg-white px-4 text-xs font-semibold text-[#17213a]/65">
                  <input
                    type="checkbox"
                    checked={Boolean(lesson.isPreview)}
                    onChange={(event) => update(index, { isPreview: event.target.checked })}
                    className="size-4 accent-emerald-600"
                  />
                  Free preview
                </label>
              </div>
              <input
                value={lesson.summary || ""}
                onChange={(event) => update(index, { summary: event.target.value })}
                className={inputClass}
                placeholder="Short lesson summary"
              />
              <textarea
                value={lesson.body || ""}
                onChange={(event) => update(index, { body: event.target.value })}
                className={`${inputClass} min-h-28 resize-y`}
                aria-label="Lesson notes"
                placeholder="Optional lesson notes"
              />
            </div>
          </details>
        </article>
      ))}
      <button
        type="button"
        disabled={lessons.length >= 200}
        className="rounded-lg px-2 py-1.5 text-xs font-semibold text-[#17213a]/65 hover:underline"
        onClick={() => {
          const id = crypto.randomUUID();
          onChange((current) => [...current, { id, title: "", contentType: "link" }]);
        }}
      >
        Add a lesson link
      </button>
    </fieldset>
  );
}

import {
  ALL_FORMATS,
  BlobSource,
  canEncodeAudio,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  StreamTarget,
} from "mediabunny";
import { validateVideoEdit, type StudioVideoEdit } from "./creative-studio-ui";

const MAX_EXPORT_BYTES = 256 * 1024 * 1024;
/** Browser-only export. No provider calls, hidden uploads, or server-side media buffers. */
export async function exportStudioVideo(
  file: File,
  edit: StudioVideoEdit,
  options: { signal: AbortSignal; onProgress: (fraction: number) => void },
) {
  options.signal.throwIfAborted();
  if (!file.size || file.size > MAX_EXPORT_BYTES) throw new Error("Choose a video up to 256 MB.");
  const input = new Input({
    source: new BlobSource(file, { maxCacheSize: 4 * 1024 * 1024 }),
    formats: ALL_FORMATS,
  });
  const controller = new AbortController();
  let conversion: Conversion | undefined;
  const stop = (reason: unknown) => {
    controller.abort(reason);
    input.dispose();
    void conversion?.cancel().catch(() => undefined);
  };
  const abort = () => stop(options.signal.reason);
  options.signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(
    () => stop(new Error("Export took too long. Try a shorter selection.")),
    5 * 60_000,
  );
  let blob = new Blob([], { type: "video/mp4" });
  try {
    const duration = await input.computeDuration();
    const selection = validateVideoEdit(edit, duration);
    if (selection.end - selection.start > 300)
      throw new Error("Export a selection of up to 5 minutes.");
    if (!selection.muted && !(await canEncodeAudio("aac"))) {
      const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
      registerAacEncoder();
    }
    controller.signal.throwIfAborted();
    const target = new StreamTarget(
      new WritableStream({
        write({ data, position }) {
          if (controller.signal.aborted) return;
          const end = position + data.byteLength;
          if (end > MAX_EXPORT_BYTES) {
            stop(new Error("The export exceeds 256 MB. Choose a shorter selection."));
            return;
          }
          blob = new Blob(
            [
              blob.slice(0, position),
              new Uint8Array(Math.max(0, position - blob.size)),
              data,
              blob.slice(end),
            ],
            { type: "video/mp4" },
          );
        },
      }),
      { chunked: true, chunkSize: 1024 * 1024 },
    );
    conversion = await Conversion.init({
      input,
      output: new Output({ format: new Mp4OutputFormat({ fastStart: false }), target }),
      trim: { start: selection.start, end: selection.end },
      // Packet copying may expand a trim to keyframes. Re-encode the selected range.
      copy: false,
      video: { codec: "avc" },
      audio: selection.muted ? { discard: true } : { codec: "aac" },
      showWarnings: false,
    });
    if (
      !conversion.isValid ||
      conversion.discardedTracks.some((track) => !selection.muted || track.track.type !== "audio")
    )
      throw new Error(
        "This browser cannot encode this clip. Try Chrome or Safari with an H.264 MP4 source.",
      );
    controller.signal.throwIfAborted();
    conversion.onProgress = (fraction) => {
      if (!controller.signal.aborted) options.onProgress(fraction);
    };
    await conversion.execute();
    controller.signal.throwIfAborted();
    if (!blob.size) throw new Error("The video could not be exported. Try a shorter selection.");
    return blob;
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal.removeEventListener("abort", abort);
    await conversion?.cancel().catch(() => undefined);
    input.dispose();
  }
}

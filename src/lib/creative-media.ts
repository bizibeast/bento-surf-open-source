import type { CreativeFrame } from "./creative-claude.server";
export async function imageReferenceFrame(file: Blob): Promise<CreativeFrame> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 768 / image.width, 768 / image.height),
      canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image preview is unavailable.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.75, 0.55, 0.35, 0.2]) {
      const base64 = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (base64.length <= 90000) return { mimeType: "image/jpeg", base64 };
    }
    throw new Error("Try a smaller reference image.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function videoReferenceFrames(
  file: Blob,
  signal?: AbortSignal,
): Promise<{ duration: number; frames: CreativeFrame[] }> {
  const url = URL.createObjectURL(file),
    video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  const wait = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => finish(new Error("Video preview timed out. Try an H.264 MP4.")),
        15000,
      );
      const done = () => finish(),
        fail = () => finish(new Error("This video could not be decoded.")),
        abort = () => finish(signal?.reason || new DOMException("Cancelled", "AbortError"));
      function finish(error?: unknown) {
        clearTimeout(timer);
        video.removeEventListener(event, done);
        video.removeEventListener("error", fail);
        signal?.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve();
      }
      video.addEventListener(event, done, { once: true });
      video.addEventListener("error", fail, { once: true });
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  try {
    const ready = wait("loadeddata");
    video.src = url;
    await ready;
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 3600)
      throw new Error("Choose footage under one hour.");
    const canvas = document.createElement("canvas"),
      scale = Math.min(1, 640 / video.videoWidth, 640 / video.videoHeight);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Frame preview is unavailable.");
    const frames: CreativeFrame[] = [];
    for (let i = 0; i < 8; i++) {
      signal?.throwIfAborted();
      const timestamp = Math.min(duration - 0.01, ((i + 0.5) * duration) / 8);
      const seek = wait("seeked");
      video.currentTime = Math.max(0, timestamp);
      await seek;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      let base64 = canvas.toDataURL("image/jpeg", 0.55).split(",")[1];
      if (base64.length > 90000) base64 = canvas.toDataURL("image/jpeg", 0.2).split(",")[1];
      if (base64.length > 90000) throw new Error("A frame is too large. Try a smaller source.");
      frames.push({ mimeType: "image/jpeg", base64, timestamp });
    }
    return { duration, frames };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
export async function downloadCreativeSource(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error("The source media could not load.");
  const reader = response.body.getReader(),
    chunks: Uint8Array<ArrayBuffer>[] = [],
    limit = 256 * 1024 * 1024;
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw new Error("Source media exceeds 256 MB.");
      chunks.push(new Uint8Array(part.value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return new Blob(chunks, {
    type: response.headers.get("content-type") || "application/octet-stream",
  });
}

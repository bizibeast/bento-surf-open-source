import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioSample,
  AudioSampleSource,
  BlobSource,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_MEDIUM,
  StreamTarget,
  VideoSampleSink,
  canEncodeAudio,
} from "mediabunny";
import {
  creativeDocumentSchema,
  creativeDuration,
  type CreativeVideoDocument,
} from "./creative-studio";

export async function renderCreativeVideo(
  file: Blob,
  unparsed: CreativeVideoDocument,
  options: { signal: AbortSignal; onProgress: (value: number) => void },
) {
  const doc = creativeDocumentSchema.parse(unparsed);
  if (doc.kind !== "video") throw new Error("A video timeline is required.");
  if (!file.size || file.size > 256 * 1024 * 1024)
    throw new Error("Choose source footage under 256 MB.");
  const input = new Input({
    source: new BlobSource(file, { maxCacheSize: 4 * 1024 * 1024 }),
    formats: ALL_FORMATS,
  });
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(5 * 60_000)]);
  let output: Output | undefined;
  let blob = new Blob([], { type: "video/mp4" });
  const abort = () => {
    void output?.cancel().catch(() => undefined);
    input.dispose();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    const duration = await input.computeDuration();
    if (doc.clips.some((c) => c.end > duration + 0.01))
      throw new Error("A cut extends beyond the actual source video.");
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("No video track was found.");
    const width = await track.getDisplayWidth(),
      height = await track.getDisplayHeight();
    const scale = Math.min(1, 1920 / width, 1920 / height);
    const [w, h] =
      doc.format === "portrait"
        ? [720, 1280]
        : doc.format === "landscape"
          ? [1280, 720]
          : doc.format === "square"
            ? [1080, 1080]
            : [Math.floor((width * scale) / 2) * 2, Math.floor((height * scale) / 2) * 2];
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Video rendering is unavailable.");
    const target = new StreamTarget(
      new WritableStream({
        write({ data, position }) {
          signal.throwIfAborted();
          const end = position + data.byteLength;
          if (end > 256 * 1024 * 1024)
            throw new Error("The export exceeds 256 MB. Shorten the timeline.");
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
    output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
    const video = new CanvasSource(canvas, { codec: "avc", bitrate: QUALITY_MEDIUM });
    output.addVideoTrack(video, { frameRate: 30 });
    const audioTrack = doc.muted ? null : await input.getPrimaryAudioTrack();
    let audio: AudioSampleSource | undefined;
    if (audioTrack) {
      if (!(await canEncodeAudio("aac"))) {
        const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
        registerAacEncoder();
      }
      audio = new AudioSampleSource({ codec: "aac", bitrate: 128000 });
      output.addAudioTrack(audio);
    }
    await output.start();
    await document.fonts?.ready;
    const sink = new VideoSampleSink(track),
      total = creativeDuration(doc);
    let elapsed = 0;
    for (const clip of doc.clips) {
      const length = clip.end - clip.start;
      const videoWork = async () => {
        for (let t = 0; t < length - 0.00001; t += 1 / 30) {
          signal.throwIfAborted();
          const sourceTime = clip.start + t;
          const sample = await sink.getSample(sourceTime);
          if (!sample) throw new Error("A source frame could not be decoded.");
          try {
            const timestamp = elapsed + t;
            const fit = Math.max(w / sample.displayWidth, h / sample.displayHeight);
            ctx.fillStyle = "#111";
            ctx.fillRect(0, 0, w, h);
            sample.draw(
              ctx,
              (w - sample.displayWidth * fit) / 2,
              (h - sample.displayHeight * fit) / 2,
              sample.displayWidth * fit,
              sample.displayHeight * fit,
            );
            const caption = doc.captions.find((c) => c.start <= timestamp && c.end > timestamp);
            if (caption) {
              const font = Math.max(20, Math.round(w * 0.045));
              ctx.font = `${doc.style.typography === "bold" ? 700 : 500} ${font}px ${doc.style.typography === "editorial" ? '"Instrument Serif", Georgia, serif' : "Inter, sans-serif"}`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              const words = caption.text.split(/\s+/),
                lines: string[] = [];
              let line = "";
              for (const word of words) {
                if (ctx.measureText(line + " " + word).width > w * 0.85 && line) {
                  lines.push(line);
                  line = word;
                } else line += (line ? " " : "") + word;
              }
              if (line) lines.push(line);
              const y = h * 0.82;
              lines.forEach((value, index) => {
                const yy = y + (index - (lines.length - 1) / 2) * font * 1.3;
                const textWidth = Math.min(w * 0.9, ctx.measureText(value).width);
                ctx.fillStyle = doc.style.background + "eb";
                ctx.fillRect((w - textWidth) / 2 - 12, yy - font * 0.7, textWidth + 24, font * 1.4);
                ctx.fillStyle = doc.style.foreground;
                ctx.fillText(value, w / 2, yy, w * 0.9);
              });
            }
            await video.add(timestamp, Math.min(1 / 30, length - t));
            options.onProgress(Math.min(1, (timestamp + 1 / 30) / total));
          } finally {
            sample.close();
          }
        }
      };
      const audioWork = async () => {
        if (!audio || !audioTrack) return;
        const audioSink = new AudioBufferSink(audioTrack);
        for await (const part of audioSink.buffers(clip.start, clip.end)) {
          signal.throwIfAborted();
          const start = Math.max(
              0,
              Math.ceil((clip.start - part.timestamp) * part.buffer.sampleRate),
            ),
            end = Math.min(
              part.buffer.length,
              Math.floor((clip.end - part.timestamp) * part.buffer.sampleRate),
            );
          if (end <= start) continue;
          const buffer = new AudioBuffer({
            numberOfChannels: part.buffer.numberOfChannels,
            length: end - start,
            sampleRate: part.buffer.sampleRate,
          });
          for (let c = 0; c < buffer.numberOfChannels; c++)
            buffer.copyToChannel(part.buffer.getChannelData(c).subarray(start, end), c);
          for (const sample of AudioSample.fromAudioBuffer(
            buffer,
            elapsed + Math.max(0, part.timestamp + start / part.buffer.sampleRate - clip.start),
          )) {
            try {
              await audio.add(sample);
            } finally {
              sample.close();
            }
          }
        }
      };
      await Promise.all([videoWork(), audioWork()]);
      elapsed += length;
    }
    video.close();
    audio?.close();
    await output.finalize();
    signal.throwIfAborted();
    return blob;
  } catch (error) {
    await output?.cancel().catch(() => undefined);
    throw signal.aborted ? signal.reason : error;
  } finally {
    signal.removeEventListener("abort", abort);
    input.dispose();
  }
}

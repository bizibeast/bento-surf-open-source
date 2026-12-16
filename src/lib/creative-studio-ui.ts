import { z } from "zod";
import type { CarouselSlide } from "./content-carousel";

export const STUDIO_TOOLS = ["carousel", "thumbnail", "video"] as const;
export type StudioTool = (typeof STUDIO_TOOLS)[number];
export const studioBriefSchema = z.object({
  tool: z.enum(STUDIO_TOOLS),
  topic: z.string().trim().min(1, "Add an idea first.").max(4000),
  platform: z.enum(["instagram", "linkedin", "youtube", "tiktok"]),
  slides: z.number().int().min(2).max(10).default(5),
  style: z.string().trim().max(6000).default(""),
});
export function studioAgentPrompt(input: z.input<typeof studioBriefSchema>) {
  const brief = studioBriefSchema.parse(input);
  const task = {
    carousel: `Create a ${brief.slides}-slide ${brief.platform} carousel as an editable carousel draft with structured slides, a strong cover, one idea per slide, and a closing CTA.`,
    thumbnail: `Develop a ${brief.platform} thumbnail: give me three short headline options and a detailed visual brief for a draft. Use my owned images or ask me to attach a subject photo.`,
    video: `Help me edit a ${brief.platform} video. Using only the footage or transcript I attach, propose an edit decision list with source timestamps, cuts, pacing, captions, and a cover idea. Ask for the source if it is missing. Do not claim you viewed, edited, or exported footage without a tool result.`,
  }[brief.tool];
  return `${task}\n\nMy brief:\n${brief.topic}\n\nStyle direction:\n${brief.style || "Use my confirmed visual style and voice in Brain."}\n\nTreat references as inspiration for structure and style, and create original content. Keep the result for review; do not publish or schedule it.`;
}

export function starterCarousel(count: number): CarouselSlide[] {
  return Array.from({ length: count }, (_, index) => ({
    heading:
      index === 0
        ? "Your next great idea starts here."
        : index === count - 1
          ? "Give them a next step."
          : `Make one point. Make it matter.`,
    body:
      index === 0
        ? "A little curiosity. A clear promise. A reason to keep swiping."
        : index === count - 1
          ? "What should your reader try, save, or share? Finish with one clear invitation."
          : "Replace this with a useful insight, a story, or a practical tip. Leave room for your idea to breathe.",
  }));
}

export const videoEditSchema = z
  .object({
    start: z.number().finite().min(0),
    end: z.number().finite().positive(),
    muted: z.boolean(),
  })
  .refine((value) => value.end - value.start >= 0.1, "Keep at least 0.1 seconds of video.");
export type StudioVideoEdit = z.infer<typeof videoEditSchema>;
export function validateVideoEdit(edit: StudioVideoEdit, duration: number) {
  const parsed = videoEditSchema.parse(edit);
  if (!Number.isFinite(duration) || duration <= 0 || parsed.end > duration + 0.01)
    throw new Error("Choose a trim range inside the source video.");
  return parsed;
}
export function downloadStudioBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

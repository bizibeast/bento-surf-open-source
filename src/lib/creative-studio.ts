import { z } from "zod";

export const CREATIVE_KINDS = ["carousel", "thumbnail", "video"] as const;
export type CreativeKind = (typeof CREATIVE_KINDS)[number];
export const creativeStyleSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    direction: z.string().trim().max(6000),
    accent: z.string().regex(/^#[0-9a-f]{6}$/i),
    background: z.string().regex(/^#[0-9a-f]{6}$/i),
    foreground: z.string().regex(/^#[0-9a-f]{6}$/i),
    typography: z.enum(["editorial", "sans", "bold"]),
    pacing: z.enum(["calm", "balanced", "quick"]),
    referenceKeys: z.array(z.string().max(500)).max(6).default([]),
  })
  .strict();
export type CreativeStyle = z.infer<typeof creativeStyleSchema>;
export const DEFAULT_CREATIVE_STYLE: CreativeStyle = {
  name: "Bento editorial",
  direction: "One clear idea at a time. Generous space, warm contrast, a little personality.",
  accent: "#31577f",
  background: "#f7f4ed",
  foreground: "#17213a",
  typography: "editorial",
  pacing: "balanced",
  referenceKeys: [],
};
const slide = z
  .object({ heading: z.string().trim().min(1).max(90), body: z.string().trim().min(1).max(360) })
  .strict();
const clip = z
  .object({ start: z.number().finite().min(0), end: z.number().finite().positive().max(3600) })
  .strict()
  .refine((c) => c.end - c.start >= 0.1, "A clip needs at least 0.1 seconds.");
const caption = z
  .object({
    start: z.number().finite().min(0),
    end: z.number().finite().positive(),
    text: z.string().trim().min(1).max(120),
  })
  .strict()
  .refine((c) => c.end > c.start, "Caption end must follow its start.");
const common = { schemaVersion: z.literal(1), style: creativeStyleSchema };
export const creativeDocumentSchema = z
  .discriminatedUnion("kind", [
    z
      .object({ ...common, kind: z.literal("carousel"), slides: z.array(slide).min(2).max(10) })
      .strict(),
    z
      .object({
        ...common,
        kind: z.literal("thumbnail"),
        headline: z.string().trim().min(1).max(100),
        eyebrow: z.string().max(45),
        format: z.enum(["landscape", "portrait"]),
        layout: z.enum(["editorial", "bold", "minimal"]),
        imageKey: z.string().max(500).nullable(),
      })
      .strict(),
    z
      .object({
        ...common,
        kind: z.literal("video"),
        sourceKey: z.string().max(500).nullable(),
        sourceDuration: z.number().finite().positive().max(3600).nullable(),
        clips: z.array(clip).min(1).max(24),
        captions: z.array(caption).max(80),
        format: z.enum(["original", "portrait", "landscape", "square"]),
        muted: z.boolean(),
        transcript: z.string().max(16000),
      })
      .strict(),
  ])
  .superRefine((doc, ctx) => {
    if (doc.kind !== "video") return;
    const duration = doc.clips.reduce((sum, c) => sum + c.end - c.start, 0);
    if (duration > 300)
      ctx.addIssue({
        code: "custom",
        message: "Keep the finished video under five minutes.",
        path: ["clips"],
      });
    if (doc.sourceDuration !== null && doc.clips.some((c) => c.end > doc.sourceDuration! + 0.01))
      ctx.addIssue({
        code: "custom",
        message: "Cuts must fit inside the source footage.",
        path: ["clips"],
      });
    if (doc.captions.some((c) => c.end > duration + 0.01))
      ctx.addIssue({
        code: "custom",
        message: "Captions use the finished video's timeline and must fit within it.",
        path: ["captions"],
      });
    if (doc.captions.some((c, i) => i > 0 && c.start < doc.captions[i - 1].end))
      ctx.addIssue({
        code: "custom",
        message: "Keep captions ordered without overlaps.",
        path: ["captions"],
      });
  });
export type CreativeDocument = z.infer<typeof creativeDocumentSchema>;
export type CreativeVideoDocument = Extract<CreativeDocument, { kind: "video" }>;
export const creativeSaveSchema = z
  .object({
    id: z.string().uuid(),
    expectedRevision: z.number().int().min(0),
    title: z.string().trim().min(1).max(160),
    templateId: z.string().max(80),
    document: creativeDocumentSchema,
  })
  .strict();
export type CreativeSave = z.infer<typeof creativeSaveSchema>;
export type CreativeOutput = {
  key: string;
  url: string;
  mimeType: string;
  size: number;
  name: string;
};
export type CreativeProject = {
  id: string;
  title: string;
  templateId: string;
  document: CreativeDocument;
  revision: number;
  outputs: CreativeOutput[];
  outputRevision: number | null;
  updatedAt: string;
  createdAt: string;
};
export type CreativeSavedStyle = {
  id: string;
  revision: number;
  style: CreativeStyle;
  updatedAt: string;
};
export const CREATIVE_TEMPLATES = [
  {
    id: "carousel-story",
    kind: "carousel",
    title: "The little story",
    description: "A promise, a story, a useful takeaway.",
    tag: "Editorial",
    tint: "sky",
  },
  {
    id: "carousel-list",
    kind: "carousel",
    title: "Good things, in a list",
    description: "Give each useful idea its own space.",
    tag: "Educational",
    tint: "mint",
  },
  {
    id: "thumbnail-editorial",
    kind: "thumbnail",
    title: "A fresh perspective",
    description: "Quiet confidence. A title that pulls you in.",
    tag: "Editorial",
    tint: "lavender",
  },
  {
    id: "thumbnail-bold",
    kind: "thumbnail",
    title: "The big idea",
    description: "A little louder. Made to stop the scroll.",
    tag: "Bold",
    tint: "rose",
  },
  {
    id: "video-quickcut",
    kind: "video",
    title: "Small moments",
    description: "Quick cuts and clear captions for a short story.",
    tag: "Quick cut",
    tint: "rose",
  },
  {
    id: "video-story",
    kind: "video",
    title: "Let the story breathe",
    description: "A calmer rhythm for the moments that matter.",
    tag: "Story",
    tint: "amber",
  },
] as const;
export function creativeTemplate(
  id: string,
  style: CreativeStyle = DEFAULT_CREATIVE_STYLE,
): CreativeDocument {
  const template = CREATIVE_TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error("Choose an available Bento template.");
  const base = { schemaVersion: 1 as const, style: { ...style } };
  if (template.kind === "carousel")
    return {
      ...base,
      kind: "carousel",
      slides: [
        {
          heading: "Your next great idea starts here.",
          body: "A little curiosity. A clear promise. A reason to keep swiping.",
        },
        ...Array.from({ length: 3 }, (_, i) => ({
          heading:
            template.id === "carousel-list"
              ? `A useful idea, ${i + 1} of 3.`
              : "Make one point. Make it matter.",
          body: "Make this your own. Share a useful insight, a personal story, or something worth saving.",
        })),
        {
          heading: "Give them a next step.",
          body: "What should your reader try, save, or share? Finish with one clear invitation.",
        },
      ],
    };
  if (template.kind === "thumbnail")
    return {
      ...base,
      kind: "thumbnail",
      headline: "Small changes.\nBig difference.",
      eyebrow: "A FRESH PERSPECTIVE",
      format: "landscape",
      layout: template.id === "thumbnail-bold" ? "bold" : "editorial",
      imageKey: null,
    };
  return {
    ...base,
    kind: "video",
    sourceKey: null,
    sourceDuration: null,
    clips: [{ start: 0, end: 10 }],
    captions: [],
    format: "portrait",
    muted: false,
    transcript: "",
  };
}
export function creativeMediaKeys(doc: CreativeDocument): string[] {
  return [
    ...new Set([
      ...doc.style.referenceKeys,
      ...(doc.kind === "video" && doc.sourceKey ? [doc.sourceKey] : []),
      ...(doc.kind === "thumbnail" && doc.imageKey ? [doc.imageKey] : []),
    ]),
  ];
}
export function creativeDuration(doc: CreativeVideoDocument) {
  return doc.clips.reduce((sum, c) => sum + c.end - c.start, 0);
}

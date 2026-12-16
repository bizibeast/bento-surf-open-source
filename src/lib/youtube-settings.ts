import { z } from "zod";

const language = z
  .string()
  .trim()
  .min(2)
  .max(35)
  .regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/);
const localization = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => !/[<>]/.test(v), "Translated titles cannot contain angle brackets."),
    description: z
      .string()
      .max(5_000)
      .refine(
        (v) => new TextEncoder().encode(v).byteLength <= 5_000 && !/[<>]/.test(v),
        "Translated descriptions allow 5,000 UTF-8 bytes and cannot contain angle brackets.",
      ),
  })
  .strict();

/** Writable upload fields only. Unselected options are omitted so YouTube applies its defaults. */
export const youtubeUploadSettingsSchema = z
  .object({
    tags: z.array(z.string().trim().min(1).max(100)).max(250).optional(),
    categoryId: z.string().regex(/^\d+$/).optional(),
    defaultLanguage: language.optional(),
    defaultAudioLanguage: language.optional(),
    selfDeclaredMadeForKids: z.boolean().optional(),
    containsSyntheticMedia: z.boolean().optional(),
    hasPaidProductPlacement: z.boolean().optional(),
    license: z.enum(["youtube", "creativeCommon"]).optional(),
    embeddable: z.boolean().optional(),
    publicStatsViewable: z.boolean().optional(),
    notifySubscribers: z.boolean().optional(),
    publishAt: z.string().datetime({ offset: true }).optional(),
    recordingDate: z.string().datetime({ offset: true }).optional(),
    localizations: z.record(language, localization).optional(),
    brandPartner: z
      .object({
        channelId: z
          .string()
          .regex(/^UC[A-Za-z0-9_-]{22}$/)
          .optional(),
        channelHandle: z
          .string()
          .trim()
          .regex(/^@[^\s/]+$/)
          .max(100)
          .optional(),
      })
      .strict()
      .refine((v) => Boolean(v.channelId) !== Boolean(v.channelHandle), {
        message: "Identify the brand partner with either a channel ID or a handle.",
      })
      .optional(),
    playlistIds: z
      .array(
        z
          .string()
          .regex(/^[A-Za-z0-9_-]+$/)
          .max(100),
      )
      .max(20)
      .optional(),
    captions: z
      .array(
        z
          .object({
            language,
            name: z.string().trim().max(150),
            isDraft: z.boolean(),
            content: z.string().min(1).max(128_000),
          })
          .strict(),
      )
      .max(10)
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.tags && youtubeTagsLength(v.tags) > 500)
      ctx.addIssue({
        code: "custom",
        path: ["tags"],
        message:
          "YouTube tags must total 500 characters or fewer, including separators and quotes around tags with spaces.",
      });
    if (v.localizations && Object.keys(v.localizations).length && !v.defaultLanguage)
      ctx.addIssue({
        code: "custom",
        path: ["defaultLanguage"],
        message: "Choose the title language before adding translations.",
      });
    if (v.brandPartner && v.hasPaidProductPlacement === false)
      ctx.addIssue({
        code: "custom",
        path: ["hasPaidProductPlacement"],
        message:
          "Linking a brand partner declares paid promotion. Choose Yes or remove the brand partner.",
      });
    if (
      new Set(v.captions?.map((c) => `${c.language}:${c.name}`)).size !== (v.captions?.length || 0)
    )
      ctx.addIssue({
        code: "custom",
        path: ["captions"],
        message: "Use a different language or name for each caption track.",
      });
  });

export type YouTubeUploadSettings = z.infer<typeof youtubeUploadSettingsSchema>;

export function youtubeTagsLength(tags: string[]) {
  return tags.reduce(
    (n, tag) => n + tag.length + (tag.includes(" ") ? 2 : 0),
    Math.max(0, tags.length - 1),
  );
}

export function youtubeSettingsError(settings: Record<string, unknown>) {
  const parsed = youtubeUploadSettingsSchema.safeParse(settings);
  if (!parsed.success) return parsed.error.issues[0]?.message || "Check your YouTube settings.";
  if (
    settings.youtubePrivacy !== undefined &&
    !["private", "unlisted", "public"].includes(String(settings.youtubePrivacy))
  )
    return "Choose a valid YouTube visibility.";
  if (parsed.data.publishAt && settings.youtubePrivacy !== "private")
    return "YouTube scheduled publishing requires Private visibility.";
  if (parsed.data.publishAt && Date.parse(parsed.data.publishAt) <= Date.now())
    return "Choose a future YouTube publish time before uploading this video.";
  return null;
}

export function youtubeUploadMetadata(
  title: string,
  description: string,
  settings: Record<string, unknown>,
) {
  const values = youtubeUploadSettingsSchema.parse(settings);
  const snippet: Record<string, unknown> = { title, description };
  const status: Record<string, unknown> = {};
  for (const key of ["tags", "categoryId", "defaultLanguage", "defaultAudioLanguage"] as const)
    if (values[key] !== undefined) snippet[key] = values[key];
  if (settings.youtubePrivacy !== undefined) status.privacyStatus = settings.youtubePrivacy;
  for (const key of [
    "selfDeclaredMadeForKids",
    "containsSyntheticMedia",
    "license",
    "embeddable",
    "publicStatsViewable",
    "publishAt",
  ] as const)
    if (values[key] !== undefined) status[key] = values[key];
  const metadata: Record<string, unknown> = { snippet, status };
  if (values.recordingDate) metadata.recordingDetails = { recordingDate: values.recordingDate };
  if (values.localizations && Object.keys(values.localizations).length)
    metadata.localizations = values.localizations;
  if (values.hasPaidProductPlacement !== undefined)
    metadata.paidProductPlacementDetails = {
      hasPaidProductPlacement: values.hasPaidProductPlacement,
    };
  if (values.brandPartner) metadata.brandPartner = values.brandPartner;
  return metadata;
}

/** Shared by both MCP endpoints; the scheduler adds title, visibility and media separately. */
export const youtubeUploadSettingsShape = youtubeUploadSettingsSchema.shape;

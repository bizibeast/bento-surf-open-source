import { z } from "zod-v4";

export const mcpDraftMetadataShape = {
  clientRequestId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      "Stable ID for this draft. Identical retries return the existing draft; different content requires a new ID.",
    ),
  contentKind: z.enum(["post", "script"]).default("post"),
  evidence: z
    .object({
      brainDocumentIds: z.array(z.uuid()).max(20).default([]),
      brainSourceIds: z.array(z.uuid()).max(20).default([]),
      analyticsPostIds: z.array(z.uuid()).max(25).default([]),
    })
    .strict()
    .optional(),
};
export const mcpDraftMetadataSchema = z.object(mcpDraftMetadataShape);

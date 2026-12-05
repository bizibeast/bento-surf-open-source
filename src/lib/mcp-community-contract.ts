import { z } from "zod";
import { communityImageUrlSchema } from "./community-branding";
import { parsePublicHttpUrl } from "./safe-url";

const uuid = z.string().uuid();
const version = z.string().datetime({ offset: true });
// Discovery must describe an input shape without Zod output transforms.
// The executor normalizes with the same appearance schema used by the dashboard.
const imageInput = z
  .string()
  .trim()
  .max(2_048)
  .nullable()
  .refine(
    (value) => communityImageUrlSchema.safeParse(value).success,
    "Use a public HTTP or HTTPS image URL.",
  );
const channelFields = {
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(500).default(""),
  postingMode: z.enum(["members", "creator"]),
};

export const communityWorkspaceInputSchema = z.object({
  productId: uuid.optional(),
  channelId: uuid.optional(),
});

export const communityMutationInputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("invite_member"),
    productId: uuid,
    email: z.string().trim().email().max(254),
    name: z.string().trim().max(120).optional(),
    role: z.enum(["member", "moderator"]).default("member"),
    notificationsEnabled: z.boolean().default(true),
  }),
  z.object({
    action: z.literal("set_member_status"),
    grantId: uuid,
    status: z.enum(["active", "revoked"]),
  }),
  z.object({
    action: z.literal("update_member"),
    grantId: uuid,
    role: z.enum(["member", "moderator"]),
    notificationsEnabled: z.boolean(),
  }),
  z.object({
    action: z.literal("create_post"),
    productId: uuid,
    channelId: uuid.optional(),
    body: z.string().trim().min(1).max(10_000),
    pinned: z.boolean().default(false),
    resources: z
      .array(
        z.object({
          label: z.string().trim().max(80),
          url: z
            .string()
            .trim()
            .max(2_000)
            .refine(
              (value) => Boolean(parsePublicHttpUrl(value, { requireHttps: true })),
              "Use a public HTTPS resource URL.",
            ),
        }),
      )
      .max(5)
      .default([]),
  }),
  z.object({ action: z.literal("pin_post"), productId: uuid, postId: uuid, pinned: z.boolean() }),
  z.object({ action: z.literal("delete_post"), productId: uuid, postId: uuid }),
  z.object({
    action: z.literal("create_comment"),
    productId: uuid,
    postId: uuid,
    body: z.string().trim().min(1).max(3_000),
  }),
  z.object({
    action: z.literal("moderate"),
    productId: uuid,
    contentId: uuid,
    kind: z.enum(["post", "comment"]),
    status: z.enum(["published", "hidden", "removed"]),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal("update_settings"),
    productId: uuid,
    expectedUpdatedAt: version.optional(),
    welcomeMessage: z.string().trim().min(1).max(2_000),
    rules: z.string().trim().max(5_000),
    allowMemberPosts: z.boolean(),
  }),
  z.object({ action: z.literal("create_channel"), productId: uuid, ...channelFields }),
  z.object({
    action: z.literal("save_channel"),
    productId: uuid,
    ...channelFields,
    channelId: uuid,
    archived: z.boolean(),
    expectedUpdatedAt: version,
  }),
  z.object({
    action: z.literal("update_branding"),
    productId: uuid,
    communityAvatarUrl: imageInput,
    communityCoverUrl: imageInput,
    expectedUpdatedAt: version.optional(),
  }),
  z.object({ action: z.literal("delete_community"), productId: uuid }),
]);

import { z } from "zod";
export const id = z.string().regex(/^\d{1,40}$/);
export const postId = z.string().regex(/^\d{1,40}(_\d{1,40})?$/);
export const operation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("delete"), postId, confirmed: z.literal(true) }),
  z.object({ action: z.literal("replies"), postId: id }),
  z.object({ action: z.literal("moderate"), postId: id, replyId: id, hide: z.boolean() }),
]);
export const market = z.enum(["BR", "JP", "TW", "US", "VN"]);

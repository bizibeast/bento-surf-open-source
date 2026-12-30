import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { creativeSaveSchema } from "./creative-studio";
import {
  creativeIdeaSchema,
  getCreativePlannerForUser,
  saveCreativeIdeaForUser,
  attachCreativeOutputs,
  creativeRenderManifest,
  creativeStyleSaveSchema,
  deleteCreativeProjectForUser,
  getCreativeProjectForUser,
  getCreativeWorkspaceForUser,
  saveCreativeProjectForUser,
  saveCreativeStyleForUser,
} from "./creative-studio.server";
import {
  creativeExtractStyleSchema,
  creativeGenerateSchema,
  extractCreativeStyle,
  generateCreativeDocument,
} from "./creative-claude.server";
import { withWorkspaceManagedProviderBudget } from "./provider-budget.server";
import { enforceRequestRateLimit } from "./request-security.server";
const ref = z.object({ id: z.string().uuid(), revision: z.number().int().positive() }).strict();
export const getCreativeWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => getCreativeWorkspaceForUser(context.userId));
export const getCreativeProject = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(({ context, data }) => getCreativeProjectForUser(context.userId, data.id));
export const saveCreativeProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => creativeSaveSchema.parse(input))
  .handler(({ context, data }) => saveCreativeProjectForUser(context.userId, data));
export const saveCreativeStyle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => creativeStyleSaveSchema.parse(input))
  .handler(({ context, data }) => saveCreativeStyleForUser(context.userId, data));
export const getCreativeManifest = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(({ context, data }) => creativeRenderManifest(context.userId, data.id));
export const saveCreativeOutputs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    ref.extend({ keys: z.array(z.string().max(500)).min(1).max(10) }).parse(input),
  )
  .handler(({ context, data }) =>
    attachCreativeOutputs(context.userId, data.id, data.revision, data.keys),
  );
export const exportCreativeImages = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => ref.parse(input))
  .handler(async ({ context, data }) => {
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "creative-image-export",
      context.userId,
    );
    return (await import("./creative-images.server")).renderCreativeImages(
      context.userId,
      data.id,
      data.revision,
    );
  });
export const deleteCreativeProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => ref.parse(input))
  .handler(({ context, data }) =>
    deleteCreativeProjectForUser(context.userId, data.id, data.revision),
  );
export const generateCreativeArtifact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => creativeGenerateSchema.parse(input))
  .handler(async ({ context, data }) => {
    await enforceRequestRateLimit("EXPENSIVE_API_RATE_LIMITER", "creative-claude", context.userId);
    return withWorkspaceManagedProviderBudget(
      { workspaceId: context.workspaceId, authUserId: context.authUserId },
      () => generateCreativeDocument(context.workspaceId, data),
    );
  });
export const analyzeCreativeStyle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => creativeExtractStyleSchema.parse(input))
  .handler(async ({ context, data }) => {
    await enforceRequestRateLimit(
      "EXPENSIVE_API_RATE_LIMITER",
      "creative-style-analysis",
      context.userId,
    );
    return withWorkspaceManagedProviderBudget(
      { workspaceId: context.workspaceId, authUserId: context.authUserId },
      () => extractCreativeStyle(context.workspaceId, data),
    );
  });

export const getCreativePlanner = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => getCreativePlannerForUser(context.userId));
export const saveCreativeIdea = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => creativeIdeaSchema.parse(input))
  .handler(({ context, data }) => saveCreativeIdeaForUser(context.userId, data));

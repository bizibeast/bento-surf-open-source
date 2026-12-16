/* eslint-disable @typescript-eslint/no-explicit-any -- New service-role rows are parsed at the API boundary. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requirePlanEntitlement, hasPlanEntitlement } from "./plan.server";
import { getMediaBucket, mediaObjectUrl, validateMediaObjectKey } from "./r2-storage.server";
import {
  CREATIVE_TEMPLATES,
  creativeDocumentSchema,
  creativeMediaKeys,
  creativeSaveSchema,
  creativeStyleSchema,
  type CreativeProject,
  type CreativeOutput,
  type CreativeSavedStyle,
  type CreativeSave,
} from "./creative-studio";
import { z } from "zod";
import { brainItemFromRow } from "./content-brain";
import { BRAIN_ITEM_COLUMNS } from "./large-table-columns";
import { plannerDetailsSchema } from "./content-planner";
const db = () => supabaseAdmin as any;
export async function requireCreativeWorkspace(userId: string) {
  await requirePlanEntitlement(
    userId,
    "mcpSocialAutomation",
    "The creative studio and your own AI agent are included with Creator.",
  );
}
export function parseCreativeProject(row: any): CreativeProject {
  return {
    id: row.id,
    title: row.title,
    templateId: row.template_id,
    document: creativeDocumentSchema.parse(row.document),
    revision: row.revision,
    outputs: Array.isArray(row.outputs) ? row.outputs : [],
    outputRevision: row.output_revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
export async function ownedCreativeAsset(
  userId: string,
  key: string,
  kind?: "image" | "video",
): Promise<CreativeOutput> {
  if (!validateMediaObjectKey(key) || !key.startsWith(`users/${userId}/`))
    throw new Error("Choose media owned by this workspace.");
  const object = await getMediaBucket().head(key);
  const mime = object?.httpMetadata?.contentType?.split(";")[0] || "";
  if (
    !object ||
    object.size <= 0 ||
    object.size > 256 * 1024 * 1024 ||
    !/^image\/(png|jpeg|webp)$|^video\/(mp4|webm|quicktime)$/.test(mime)
  )
    throw new Error("This image or video is unavailable or exceeds 256 MB.");
  if (kind && !mime.startsWith(kind + "/")) throw new Error(`Choose a ${kind} for this field.`);
  if (mime.startsWith("image/") && object.size > 20 * 1024 * 1024)
    throw new Error("Choose a reference image under 20 MB.");
  return {
    key,
    url: mediaObjectUrl(key),
    mimeType: mime,
    size: object.size,
    name: object.customMetadata?.originalFilename || key.split("/").at(-1) || "Media",
  };
}
export async function getCreativeWorkspaceForUser(userId: string) {
  await requireCreativeWorkspace(userId);
  const [projects, styles, hosted] = await Promise.all([
    db()
      .from("creative_projects")
      .select("*")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(100),
    db()
      .from("creative_styles")
      .select("*")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(20),
    hasPlanEntitlement(userId, "contentAgent"),
  ]);
  if (projects.error || styles.error) throw new Error("Your creative workspace could not load.");
  return {
    workspaceId: userId,
    projects: (projects.data || []).map(parseCreativeProject) as CreativeProject[],
    styles: (styles.data || []).map((r: any) => ({
      id: r.id,
      revision: r.revision,
      style: creativeStyleSchema.parse(r.style),
      updatedAt: r.updated_at,
    })) as CreativeSavedStyle[],
    templates: CREATIVE_TEMPLATES,
    hostedIncluded: hosted,
    hostedConfigured: Boolean(
      process.env.APIMART_API_KEY?.trim() || process.env.KIE_API_KEY?.trim(),
    ),
  };
}
export async function getCreativeProjectForUser(userId: string, id: string) {
  await requireCreativeWorkspace(userId);
  z.string().uuid().parse(id);
  const found = await db()
    .from("creative_projects")
    .select("*")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (found.error || !found.data) throw new Error("This project is unavailable in this workspace.");
  return parseCreativeProject(found.data);
}
export async function saveCreativeProjectForUser(userId: string, input: CreativeSave) {
  await requireCreativeWorkspace(userId);
  const data = creativeSaveSchema.parse(input);
  const template = CREATIVE_TEMPLATES.find((t) => t.id === data.templateId);
  if (!template || template.kind !== data.document.kind)
    throw new Error("Choose a template that matches this project.");
  if (data.expectedRevision > 0) {
    const current = await getCreativeProjectForUser(userId, data.id);
    if (current.revision !== data.expectedRevision)
      throw new Error("This project changed. Reload before saving your next revision.");
  }
  for (const key of creativeMediaKeys(data.document))
    await ownedCreativeAsset(
      userId,
      key,
      data.document.kind === "video" && key === data.document.sourceKey ? "video" : "image",
    );
  const result = await db().rpc("save_creative_project", {
    p_user_id: userId,
    p_id: data.id,
    p_revision: data.expectedRevision,
    p_title: data.title,
    p_template_id: data.templateId,
    p_document: data.document,
  });
  if (result.error || !result.data)
    throw new Error(
      result.error?.code === "23505"
        ? "This project already exists. Reload it before editing."
        : "The project changed or could not be saved. Reload before trying again.",
    );
  return parseCreativeProject(result.data);
}
export const creativeStyleSaveSchema = z
  .object({
    id: z.string().uuid(),
    expectedRevision: z.number().int().min(0),
    style: creativeStyleSchema,
  })
  .strict();
export async function saveCreativeStyleForUser(
  userId: string,
  input: z.infer<typeof creativeStyleSaveSchema>,
) {
  await requireCreativeWorkspace(userId);
  const data = creativeStyleSaveSchema.parse(input);
  for (const key of data.style.referenceKeys) await ownedCreativeAsset(userId, key, "image");
  const result = await db().rpc("save_creative_style", {
    p_user_id: userId,
    p_id: data.id,
    p_revision: data.expectedRevision,
    p_style: data.style,
  });
  if (result.error || !result.data)
    throw new Error("The style changed or could not be saved. Reload before trying again.");
  return {
    id: result.data.id,
    revision: result.data.revision,
    style: creativeStyleSchema.parse(result.data.style),
    updatedAt: result.data.updated_at,
  } satisfies CreativeSavedStyle;
}
export async function attachCreativeOutputs(
  userId: string,
  id: string,
  revision: number,
  keys: string[],
) {
  const project = await getCreativeProjectForUser(userId, id);
  if (project.revision !== revision)
    throw new Error("These exports belong to an older revision. Render the current project again.");
  const expected = project.document.kind === "carousel" ? project.document.slides.length : 1;
  if (keys.length !== expected || new Set(keys).size !== keys.length)
    throw new Error(`Attach exactly ${expected} distinct output files in order.`);
  if (keys.some((key) => creativeMediaKeys(project.document).includes(key)))
    throw new Error("Render new output files; source media is not a finished export.");
  const outputs = [];
  for (const key of keys)
    outputs.push(
      await ownedCreativeAsset(userId, key, project.document.kind === "video" ? "video" : "image"),
    );
  const saved = await db()
    .from("creative_projects")
    .update({ outputs, output_revision: revision, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("id", id)
    .eq("revision", revision)
    .select("*")
    .maybeSingle();
  if (saved.error || !saved.data)
    throw new Error("The project changed during export. Render the current revision again.");
  return parseCreativeProject(saved.data);
}
export async function creativeRenderManifest(userId: string, id: string) {
  const project = await getCreativeProjectForUser(userId, id);
  const assets = [];
  for (const key of creativeMediaKeys(project.document))
    assets.push(await ownedCreativeAsset(userId, key));
  return {
    schemaVersion: 1,
    project,
    assets,
    rendererSkill: "skill://bento/creative-studio/render.py",
    outputRegistration: {
      tool: "attach_creative_outputs",
      projectId: id,
      revision: project.revision,
    },
    note: "This is an edit/render manifest, not a completed export. Render it, upload output files to this workspace, then attach them to the same revision.",
  };
}
export async function deleteCreativeProjectForUser(userId: string, id: string, revision: number) {
  await requireCreativeWorkspace(userId);
  const removed = await db()
    .from("creative_projects")
    .delete()
    .eq("user_id", userId)
    .eq("id", id)
    .eq("revision", revision)
    .select("id")
    .maybeSingle();
  if (removed.error || !removed.data)
    throw new Error("The project changed or is unavailable. Reload before deleting.");
  return { deleted: true };
}

export const creativeIdeaSchema = z
  .object({
    id: z.string().uuid().optional(),
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
    title: z.string().trim().min(1).max(160),
    content: z.string().trim().min(1).max(6000),
    planner: plannerDetailsSchema.optional(),
  })
  .strict();
export async function getCreativePlannerForUser(userId: string) {
  await requireCreativeWorkspace(userId);
  const result = await db()
    .from("creator_brain_items")
    .select(BRAIN_ITEM_COLUMNS)
    .eq("user_id", userId)
    .eq("kind", "inspiration")
    .eq("status", "confirmed")
    .order("updated_at", { ascending: false })
    .limit(200);
  if (result.error) throw new Error("Your saved ideas could not load.");
  return { ideas: (result.data || []).map(brainItemFromRow), limit: 200 };
}
export async function saveCreativeIdeaForUser(
  userId: string,
  input: z.infer<typeof creativeIdeaSchema>,
) {
  await requireCreativeWorkspace(userId);
  const data = creativeIdeaSchema.parse(input);
  if (Boolean(data.id) !== Boolean(data.expectedUpdatedAt))
    throw new Error("Read the current idea and supply its updatedAt before editing.");
  if (data.id) {
    const edited = await db()
      .from("creator_brain_items")
      .update({
        title: data.title,
        content: data.content,
        ...(data.planner ? { planner: data.planner } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("id", data.id)
      .eq("kind", "inspiration")
      .eq("status", "confirmed")
      .eq("locked", false)
      .eq("updated_at", data.expectedUpdatedAt)
      .select(BRAIN_ITEM_COLUMNS)
      .maybeSingle();
    if (edited.error || !edited.data)
      throw new Error("This idea changed, is locked, or is unavailable. Reload before saving.");
    return brainItemFromRow(edited.data);
  }
  const result = await db()
    .from("creator_brain_items")
    .insert({
      user_id: userId,
      kind: "inspiration",
      title: data.title,
      content: data.content,
      provenance: "creator",
      status: "confirmed",
      locked: false,
      tags: ["planner"],
      planner: data.planner || {},
    })
    .select(BRAIN_ITEM_COLUMNS)
    .single();
  if (result.error || !result.data) throw new Error("Your idea could not be saved.");
  return brainItemFromRow(result.data);
}

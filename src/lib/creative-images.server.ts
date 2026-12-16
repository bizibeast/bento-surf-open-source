import inter from "@/assets/carousel/Inter.ttf?inline";
import serif from "@/assets/carousel/InstrumentSerif.ttf?inline";
import { rasterizeCreativeSvg } from "./content-carousel-render.server";
import { creativeImageSvg } from "./creative-image-layout";
import {
  attachCreativeOutputs,
  getCreativeProjectForUser,
  ownedCreativeAsset,
} from "./creative-studio.server";
import { getMediaBucket, sumR2UserStorageBytes } from "./r2-storage.server";
import { getStorageAllowanceMb } from "./plan.server";
const fonts = [inter, serif].map((url) =>
  Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0)),
);
export async function renderCreativeImages(userId: string, id: string, revision: number) {
  const project = await getCreativeProjectForUser(userId, id);
  if (project.revision !== revision)
    throw new Error("The project changed. Reload before exporting.");
  if (project.document.kind === "video")
    throw new Error("Use the video render manifest or visual editor for video exports.");
  if (project.outputRevision === revision && project.outputs.length) {
    try {
      for (const output of project.outputs) await ownedCreativeAsset(userId, output.key, "image");
      return project;
    } catch {
      /* Rebuild an expired export from the saved revision. */
    }
  }
  const bucket = getMediaBucket();
  let imageData: string | undefined;
  if (project.document.kind === "thumbnail" && project.document.imageKey) {
    const asset = await ownedCreativeAsset(userId, project.document.imageKey, "image");
    if (asset.size > 8 * 1024 * 1024) throw new Error("Use a thumbnail photo under 8 MB.");
    const object = await bucket.get(asset.key);
    if (!object) throw new Error("The thumbnail photo is unavailable.");
    const bytes = new Uint8Array(await object.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    imageData = `data:${asset.mimeType};base64,${btoa(binary)}`;
  }
  const count = project.document.kind === "carousel" ? project.document.slides.length : 1;
  const keys: string[] = [];
  const allowance = (await getStorageAllowanceMb(userId)) * 1024 * 1024;
  let used = await sumR2UserStorageBytes(bucket, userId);
  try {
    for (let index = 0; index < count; index++) {
      const bytes = await rasterizeCreativeSvg(
        creativeImageSvg(project.document, index, imageData),
        fonts,
      );
      if (bytes.byteLength > 8 * 1024 * 1024 || used + bytes.byteLength > allowance)
        throw new Error("Free some storage before exporting this project.");
      const key = `users/${userId}/image/${crypto.randomUUID()}.png`;
      await bucket.put(key, bytes, {
        httpMetadata: {
          contentType: "image/png",
          cacheControl: "public, max-age=31536000, immutable",
        },
        customMetadata: {
          originalFilename: `${project.document.kind}-${index + 1}.png`,
          creativeProjectId: id,
          creativeRevision: String(revision),
        },
      });
      keys.push(key);
      used += bytes.byteLength;
    }
    return await attachCreativeOutputs(userId, id, revision, keys);
  } catch (error) {
    if (keys.length) await bucket.delete(keys).catch(() => undefined);
    throw error;
  }
}

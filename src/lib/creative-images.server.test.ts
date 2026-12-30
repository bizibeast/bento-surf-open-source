// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { creativeTemplate, type CreativeProject } from "./creative-studio";
const state = vi.hoisted(() => ({
  project: null as unknown,
  objects: new Map<string, { bytes: Uint8Array; httpMetadata: unknown; customMetadata: unknown }>(),
  attach: vi.fn(),
  allowance: vi.fn(),
  raster: vi.fn(),
}));
vi.mock("@/assets/carousel/Inter.ttf?inline", async () => ({
  default:
    "data:font/ttf;base64," + (await readFile("src/assets/carousel/Inter.ttf")).toString("base64"),
}));
vi.mock("@/assets/carousel/InstrumentSerif.ttf?inline", async () => ({
  default:
    "data:font/ttf;base64," +
    (await readFile("src/assets/carousel/InstrumentSerif.ttf")).toString("base64"),
}));
vi.mock("./content-carousel-render.server", async () => {
  const { initWasm, Resvg } = await import("@resvg/resvg-wasm");
  await initWasm(await readFile("node_modules/@resvg/resvg-wasm/index_bg.wasm"));
  return {
    rasterizeCreativeSvg: async (svg: string, fonts: Uint8Array[]) => {
      state.raster(svg);
      const renderer = new Resvg(svg, {
        font: { fontBuffers: fonts, defaultFontFamily: "Inter", loadSystemFonts: false },
      });
      try {
        const image = renderer.render();
        try {
          return image.asPng().slice();
        } finally {
          image.free();
        }
      } finally {
        renderer.free();
      }
    },
  };
});
vi.mock("./creative-studio.server", () => ({
  getCreativeProjectForUser: async () => state.project,
  attachCreativeOutputs: state.attach,
  ownedCreativeAsset: async (_user: string, key: string) => {
    if (!state.objects.has(key)) throw Error("Missing");
    return { key };
  },
}));
vi.mock("./r2-storage.server", () => ({
  sumR2UserStorageBytes: async () => 0,
  getMediaBucket: () => ({
    put: async (
      key: string,
      bytes: Uint8Array,
      metadata: { httpMetadata: unknown; customMetadata: unknown },
    ) => state.objects.set(key, { bytes, ...metadata }),
    delete: async (keys: string[]) => keys.forEach((key) => state.objects.delete(key)),
  }),
}));
vi.mock("./plan.server", () => ({ getStorageAllowanceMb: state.allowance }));
import { renderCreativeImages } from "./creative-images.server";
const user = "89e584ed-4ac4-4ee6-8af9-37ae8e8a505b",
  id = "9454b911-bc04-4988-a7cb-dd2bb91e1fb3";
const project = (template: string): CreativeProject => ({
  id,
  title: "Test",
  revision: 2,
  document: creativeTemplate(template),
  templateId: template,
  outputs: [],
  outputRevision: null,
  createdAt: "now",
  updatedAt: "now",
});
beforeEach(() => {
  vi.clearAllMocks();
  state.objects.clear();
  state.project = project("carousel-story");
  state.allowance.mockResolvedValue(100);
  state.attach.mockImplementation(async () => state.project);
});
describe("actual creative PNG exports", () => {
  it("rasterizes every slide with bundled fonts and registers only owned output keys", async () => {
    await renderCreativeImages(user, id, 2);
    expect(state.objects.size).toBe(5);
    for (const [key, obj] of state.objects) {
      expect(key).toMatch(new RegExp(`^users/${user}/image/`));
      const bytes = Buffer.from(obj.bytes);
      expect(bytes.subarray(1, 4).toString()).toBe("PNG");
      expect(bytes.readUInt32BE(16)).toBe(1080);
      expect(bytes.readUInt32BE(20)).toBe(1350);
      expect(bytes.length).toBeGreaterThan(10000);
    }
    expect(state.attach).toHaveBeenCalledWith(user, id, 2, [...state.objects.keys()]);
  });
  it("renders an actual landscape thumbnail", async () => {
    state.project = project("thumbnail-bold");
    await renderCreativeImages(user, id, 2);
    const bytes = Buffer.from([...state.objects.values()][0].bytes);
    expect(bytes.readUInt32BE(16)).toBe(1280);
    expect(bytes.readUInt32BE(20)).toBe(720);
  });
  it("rejects stale revisions before rendering and deletes new files on a concurrent change", async () => {
    await expect(renderCreativeImages(user, id, 1)).rejects.toThrow("changed");
    expect(state.raster).not.toHaveBeenCalled();
    state.attach.mockRejectedValue(new Error("Revision changed while rendering"));
    await expect(renderCreativeImages(user, id, 2)).rejects.toThrow("Revision changed");
    expect(state.objects.size).toBe(0);
  });
  it("stops at the storage allowance without attaching partial exports", async () => {
    state.allowance.mockResolvedValue(0);
    await expect(renderCreativeImages(user, id, 2)).rejects.toThrow("storage");
    expect(state.attach).not.toHaveBeenCalled();
    expect(state.objects.size).toBe(0);
  });
});

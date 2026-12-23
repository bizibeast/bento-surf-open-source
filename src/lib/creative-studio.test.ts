import { describe, expect, it } from "vitest";
import {
  CREATIVE_TEMPLATES,
  creativeTemplate,
  creativeDocumentSchema,
  creativeMediaKeys,
  creativeDuration,
} from "./creative-studio";
import { creativeImageSvg, creativeImageSize } from "./creative-image-layout";

describe("shared creative documents", () => {
  it("gives each GUI/MCP template a complete valid editable document", () => {
    for (const t of CREATIVE_TEMPLATES)
      expect(creativeDocumentSchema.parse(creativeTemplate(t.id)).kind).toBe(t.kind);
  });
  it("rejects arbitrary executable or unknown fields", () => {
    expect(() =>
      creativeDocumentSchema.parse({
        ...creativeTemplate("carousel-story"),
        command: "sh anything",
      }),
    ).toThrow();
  });
  it("bounds slides and requires real copy", () => {
    const doc = creativeTemplate("carousel-story");
    if (doc.kind !== "carousel") throw Error();
    expect(() => creativeDocumentSchema.parse({ ...doc, slides: [] })).toThrow();
    expect(() =>
      creativeDocumentSchema.parse({ ...doc, slides: [...doc.slides, { heading: "", body: "x" }] }),
    ).toThrow();
  });
  it("bounds edits against source, output duration, and caption order", () => {
    const doc = creativeTemplate("video-quickcut");
    if (doc.kind !== "video") throw Error();
    const valid = {
      ...doc,
      sourceDuration: 10,
      clips: [
        { start: 6, end: 8 },
        { start: 1, end: 4 },
      ],
      captions: [
        { start: 0, end: 2, text: "First" },
        { start: 2, end: 5, text: "Second" },
      ],
    };
    expect(creativeDuration(creativeDocumentSchema.parse(valid) as typeof doc)).toBe(5);
    for (const bad of [
      { ...valid, clips: [{ start: 9, end: 11 }] },
      { ...valid, clips: [{ start: 1, end: 1.05 }] },
      { ...valid, captions: [{ start: 1, end: 6, text: "Outside" }] },
      {
        ...valid,
        captions: [
          { start: 0, end: 3, text: "a" },
          { start: 2, end: 4, text: "b" },
        ],
      },
      { ...valid, sourceDuration: 1000, clips: [{ start: 0, end: 301 }] },
    ])
      expect(() => creativeDocumentSchema.parse(bad)).toThrow();
  });
  it("deduplicates reference and source keys", () => {
    const doc = creativeTemplate("thumbnail-editorial");
    if (doc.kind !== "thumbnail") throw Error();
    expect(
      creativeMediaKeys({
        ...doc,
        imageKey: "key",
        style: { ...doc.style, referenceKeys: ["key", "ref"] },
      }),
    ).toEqual(["key", "ref"]);
  });
  it("escapes authored text and rejects remote or script image previews", () => {
    const doc = creativeTemplate("thumbnail-editorial");
    if (doc.kind !== "thumbnail") throw Error();
    const svg = creativeImageSvg({
      ...doc,
      headline: "<script>alert(1)</script>",
      eyebrow: '" & < >',
    });
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;");
    expect(svg).toContain("&amp;");
    expect(() => creativeImageSvg(doc, 0, "javascript:alert(1)")).toThrow();
    expect(() => creativeImageSvg(doc, 0, "https://example.test/image")).toThrow();
  });
  it("uses the export dimensions in the visible SVG", () => {
    for (const t of CREATIVE_TEMPLATES.filter((t) => t.kind !== "video")) {
      const doc = creativeTemplate(t.id);
      const size = creativeImageSize(doc);
      expect(creativeImageSvg(doc)).toContain(`viewBox="0 0 ${size.width} ${size.height}"`);
    }
  });
  it("keeps the preview usable while copy is cleared for replacement", () => {
    const carousel = creativeTemplate("carousel-story");
    const thumbnail = creativeTemplate("thumbnail-editorial");
    if (carousel.kind !== "carousel" || thumbnail.kind !== "thumbnail") throw Error();
    carousel.slides[0] = { heading: "", body: "" };
    thumbnail.headline = "";
    for (const document of [carousel, thumbnail]) {
      expect(creativeImageSvg(document)).toContain("<svg");
      expect(() => creativeDocumentSchema.parse(document)).toThrow();
    }
  });
});

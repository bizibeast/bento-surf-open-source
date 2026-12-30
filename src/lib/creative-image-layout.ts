import type { CreativeDocument } from "./creative-studio";
const escape = (text: string) =>
  text.replace(
    /[<>&"']/g,
    (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!,
  );
function lines(text: string, max: number) {
  const result: string[] = [];
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/)) {
      if (word.length > max) {
        if (current) {
          result.push(current);
          current = "";
        }
        for (let i = 0; i < word.length; i += max) result.push(word.slice(i, i + max));
        continue;
      }
      if (current.length + word.length + 1 > max) {
        result.push(current);
        current = word;
      } else current += (current ? " " : "") + word;
    }
    if (current) result.push(current);
  }
  return result;
}
export function creativeImageSize(doc: CreativeDocument) {
  if (doc.kind === "video") throw new Error("Choose an image project.");
  return doc.kind === "carousel"
    ? { width: 1080, height: 1350 }
    : doc.format === "portrait"
      ? { width: 1080, height: 1920 }
      : { width: 1280, height: 720 };
}
export function creativeImageSvg(doc: CreativeDocument, index = 0, imageData?: string) {
  if (doc.kind === "video") throw new Error("Choose an image project.");
  if (imageData && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(imageData))
    throw new Error("Use an embedded image preview.");
  const { width: w, height: h } = creativeImageSize(doc),
    s = doc.style,
    pad = w * 0.075;
  const cover = doc.kind === "carousel" && index === 0;
  const minimal = doc.kind === "thumbnail" && doc.layout === "minimal";
  const dark = doc.kind === "carousel" ? !cover : minimal;
  const background = dark ? s.background : s.accent,
    foreground = imageData ? "#ffffff" : dark ? s.foreground : "#ffffff";
  const heading = doc.kind === "carousel" ? doc.slides[index]?.heading : doc.headline;
  // Empty copy is a normal intermediate state while typing. Saving/exporting
  // still validates the complete document at the server boundary.
  if (heading === undefined) throw new Error("Choose an available slide.");
  const body = doc.kind === "carousel" ? doc.slides[index].body : "";
  const eyebrow =
    doc.kind === "carousel"
      ? cover
        ? "A FRESH PERSPECTIVE"
        : index === doc.slides.length - 1
          ? "YOUR NEXT STEP"
          : "ONE IDEA AT A TIME"
      : doc.eyebrow;
  const family =
    (doc.kind === "thumbnail" ? doc.layout : s.typography) === "editorial"
      ? "Instrument Serif"
      : "Inter";
  const headingSize = doc.kind === "carousel" ? 80 : w * 0.085;
  const maxChars =
    family === "Inter"
      ? Math.floor((w - pad * 2) / (headingSize * 0.65))
      : Math.floor((w - pad * 2) / (headingSize * 0.5));
  const headLines = lines(heading, maxChars);
  const size = Math.min(headingSize, (h * 0.42) / (Math.max(1, headLines.length) * 1.12));
  const headY =
    doc.kind === "carousel" ? 230 : (h - headLines.length * size * 1.12) / 2 + size * 0.8;
  const title = headLines
    .map(
      (line, i) =>
        `<text x="${pad}" y="${headY + i * size * 1.12}" font-family="${family}" font-size="${size}" font-weight="${family === "Inter" ? 700 : 400}" fill="${foreground}">${escape(line)}</text>`,
    )
    .join("");
  const bodyLines = lines(body, 42);
  const bodySvg = bodyLines
    .map(
      (line, i) =>
        `<text x="${pad}" y="${700 + i * 52}" font-family="Inter" font-size="37" fill="${foreground}">${escape(line)}</text>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${background}"/>${imageData ? `<image href="${imageData}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/><rect width="${w}" height="${h}" fill="#10192b" opacity=".52"/>` : doc.kind === "thumbnail" && !minimal ? `<circle cx="${w * 0.9}" cy="${h * 0.35}" r="${w * 0.35}" fill="white" opacity=".06"/><circle cx="${w * 0.9}" cy="${h * 0.35}" r="${w * 0.28}" fill="none" stroke="white" opacity=".15"/>` : ""}<text x="${pad}" y="${doc.kind === "carousel" ? 110 : h * 0.15}" fill="${foreground}" font-family="Inter" font-size="24" letter-spacing="2">${escape(eyebrow)}</text>${title}${bodySvg}<path d="M${pad} ${h - pad}h60" stroke="${foreground}" stroke-width="3"/>${doc.kind === "carousel" ? `<text x="${w - pad}" y="${h - pad}" text-anchor="end" font-family="Inter" font-size="22" fill="${foreground}">${String(index + 1).padStart(2, "0")} / ${String(doc.slides.length).padStart(2, "0")}</text>` : ""}</svg>`;
}

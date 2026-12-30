import type { Subject } from "./discover-interest";
export type Channel = { handle: string; id: string; topics: Subject[] };
// Match the channel ID, never infer a person's identity from a display name.
export const educators: Channel[] = [
  { handle: "aliabdaal", id: "UCoOae5nYA7VqaXzerajD0lg", topics: ["productivity", "growth"] },
  { handle: "DanKoeTalks", id: "UCWXYDYv5STLk-zoxMP2I1Lw", topics: ["growth", "productivity"] },
  { handle: "JeffSu", id: "UCwAnu01qlnVg1Ai2AbtTMaA", topics: ["ai", "productivity"] },
  { handle: "MattDAvella", id: "UCJ24N4O0bP7LGLBDvye7oCA", topics: ["growth", "productivity"] },
  { handle: "BetterIdeas", id: "UCtUId5WFnN82GdDy7DgaQ7w", topics: ["growth"] },
  { handle: "struthless", id: "UCvcEBQ0K3UsQ8bzWKHKQmbw", topics: ["growth"] },
  { handle: "productivitygame", id: "UC02x9yG9ZFF_VZp1VnMoptg", topics: ["productivity"] },
  {
    handle: "ThomasFrankExplains",
    id: "UCd_WBvzBg1UbHE8j8MIL5Ng",
    topics: ["productivity", "automation"],
  },
  { handle: "melrobbins", id: "UCk2U-Oqn7RXf-ydPqfSxG5g", topics: ["growth"] },
  { handle: "JayShetty", id: "UCbV60AGIHKz2xIGvbk0LLvg", topics: ["growth"] },
  { handle: "gregisenberg", id: "UCPjNBjflYl0-HQtUvOx0Ibw", topics: ["ai", "startups"] },
  { handle: "nateherk", id: "UC2ojq-nuP8ceeHqiroeKhBA", topics: ["ai", "automation"] },
  { handle: "ColeMedin", id: "UCMwVTLZIRRUyyVrkjDpn4pA", topics: ["coding", "automation", "ai"] },
  {
    handle: "LiamOttley",
    id: "UCui4jxDaMb53Gdh-AZUTPAg",
    topics: ["ai", "automation", "startups"],
  },
  {
    handle: "TinaHuang1",
    id: "UC2UXDak6o7rBm23k3Vv5dww",
    topics: ["productivity", "ai", "coding"],
  },
  { handle: "matthew_berman", id: "UCawZsQWqfGSbCI5yjkdVkTA", topics: ["ai"] },
  {
    handle: "DanMartell",
    id: "UCA-mWX9CvCTVFWRMb9bKc9w",
    topics: ["productivity", "startups", "ai"],
  },
  { handle: "DavidOndrej", id: "UCPGrgwfbkjTIgPoOh2q1BAg", topics: ["ai", "automation"] },
  { handle: "Howfinity", id: "UCrSvDunJEc1CME4-KvhW_3Q", topics: ["ai", "video"] },
  { handle: "AIJasonZ", id: "UCrXSVX9a1mj8l0CMLwKgMVw", topics: ["ai", "coding"] },
  { handle: "NetworkChuck", id: "UC9x0AN7BWHpCDHSm9NiJFJQ", topics: ["automation", "coding"] },
  { handle: "AlexHormozi", id: "UCUyDOdBWhC1MCxEjC46d-zw", topics: ["startups", "distribution"] },
  { handle: "WesRoth", id: "UCqcbQf6yw5KzRoDDcZ_wBSw", topics: ["ai"] },
];
const people = new Set(educators.map((c) => "https://www.youtube.com/channel/" + c.id));
export function isEducator(url?: string | null) {
  return (
    !!url &&
    (people.has(url.replace(/\/$/, "")) ||
      url.toLowerCase() === "https://www.tiktok.com/@rileybrown.ai")
  );
}

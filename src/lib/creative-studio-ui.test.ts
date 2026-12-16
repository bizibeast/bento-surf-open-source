import { describe, expect, it } from "vitest";
import { starterCarousel, studioAgentPrompt, validateVideoEdit } from "./creative-studio-ui";

describe("creative briefs", () => {
  it("carries the requested format, slide count, voice, and topic into Benny without publishing", () => {
    const prompt = studioAgentPrompt({
      tool: "carousel",
      topic: "Three things I learned",
      platform: "linkedin",
      slides: 3,
      style: "Quiet typography; one point at a time.",
    });
    expect(prompt).toContain("3-slide linkedin carousel");
    expect(prompt).toContain("Three things I learned");
    expect(prompt).toContain("Quiet typography");
    expect(prompt).toContain("do not publish or schedule");
  });
  it("does not claim a local video has been analyzed", () => {
    const prompt = studioAgentPrompt({
      tool: "video",
      topic: "A ten-second introduction",
      platform: "instagram",
    });
    expect(prompt).toContain("Ask for the source if it is missing");
    expect(prompt).toContain("Do not claim you viewed, edited, or exported");
  });
  it("requires a brief and bounds generation scope", () => {
    expect(() =>
      studioAgentPrompt({ tool: "carousel", topic: " ", platform: "instagram" }),
    ).toThrow();
    expect(() =>
      studioAgentPrompt({ tool: "carousel", topic: "Story", platform: "instagram", slides: 11 }),
    ).toThrow();
  });
  it("gives a carousel an opening and a closing CTA", () => {
    const slides = starterCarousel(5);
    expect(slides).toHaveLength(5);
    expect(slides[4].heading).toBe("Give them a next step.");
  });
});

describe("video trim validation", () => {
  it("accepts a range within the source", () =>
    expect(validateVideoEdit({ start: 2, end: 6, muted: false }, 10)).toEqual({
      start: 2,
      end: 6,
      muted: false,
    }));
  it.each([
    { start: 5, end: 2, muted: false },
    { start: 0, end: 11, muted: true },
    { start: -1, end: 3, muted: false },
    { start: 1, end: 1.05, muted: false },
    { start: NaN, end: 3, muted: true },
  ])("rejects an invalid range %j", (edit) => expect(() => validateVideoEdit(edit, 10)).toThrow());
  it("rejects unknown source duration", () =>
    expect(() => validateVideoEdit({ start: 0, end: 2, muted: false }, Infinity)).toThrow());
});

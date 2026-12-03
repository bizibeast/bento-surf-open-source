import { describe, expect, it } from "vitest";
import { communityImageUrlSchema, getCommunityBranding } from "./community-branding";

describe("community branding", () => {
  it("normalizes public image URLs and explicit clearing", () => {
    expect(communityImageUrlSchema.parse(" https://cdn.example.com/logo.webp ")).toBe(
      "https://cdn.example.com/logo.webp",
    );
    expect(communityImageUrlSchema.parse("")).toBeNull();
    expect(communityImageUrlSchema.parse(null)).toBeNull();
  });

  it.each([
    "javascript:alert(1)",
    "data:image/png;base64,abc",
    "https://localhost/a.png",
    "https://127.0.0.1/a.png",
    "https://user:pass@example.com/a.png",
    "/api/private/image",
    `https://example.com/${"x".repeat(2048)}`,
    {},
    12,
  ])("rejects unsafe image input %s", (value) => {
    expect(communityImageUrlSchema.safeParse(value).success).toBe(false);
  });

  it.each(["paid_community", "membership"])("reads branding safely for %s", (kind) => {
    expect(
      getCommunityBranding({
        kind,
        cover_url: "https://cdn.example.com/cover.jpg",
        settings: {
          communityAvatarUrl: "https://cdn.example.com/avatar.jpg",
          privateThing: "secret",
        },
      }),
    ).toEqual({
      avatarUrl: "https://cdn.example.com/avatar.jpg",
      coverUrl: "https://cdn.example.com/cover.jpg",
    });
    expect(getCommunityBranding({ kind, cover_url: "javascript:bad", settings: [] })).toEqual({
      avatarUrl: null,
      coverUrl: null,
    });
  });

  it("does not treat another product kind as a community", () => {
    expect(
      getCommunityBranding({
        kind: "course",
        cover_url: "https://cdn.example.com/cover.jpg",
        settings: { communityAvatarUrl: "https://cdn.example.com/a.jpg" },
      }),
    ).toEqual({ avatarUrl: null, coverUrl: null });
  });
});

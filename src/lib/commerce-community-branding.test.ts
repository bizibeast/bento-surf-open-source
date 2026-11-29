import { describe, expect, it } from "vitest";
import { productDraftSchema } from "./commerce.functions";
import { sanitizeCommerceSettingsForPublic } from "./commerce";

const kinds = ["paid_community", "membership"] as const;
const avatar = "https://cdn.example.com/community.png";
const draft = (kind: (typeof kinds)[number], communityAvatarUrl?: unknown) => ({
  kind,
  title: "Curious Minds",
  description: "A place to learn together.",
  pricing_type: "subscription",
  price_amount: 1900,
  currency: "usd",
  billing_interval: "month",
  cta_label: "Join the community",
  settings: {
    welcomeMessage: "Members, welcome inside.",
    benefits: ["Weekly conversations"],
    ...(communityAvatarUrl === undefined ? {} : { communityAvatarUrl }),
  },
});

describe.each(kinds)("%s community branding boundary", (kind) => {
  it("normalizes a valid avatar without discarding existing product settings", () => {
    const result = productDraftSchema.parse(draft(kind, `  ${avatar}  `));
    expect(result.settings).toMatchObject({
      communityAvatarUrl: avatar,
      welcomeMessage: "Members, welcome inside.",
      benefits: ["Weekly conversations"],
    });
  });

  it.each([null, "", "   "])("normalizes explicit avatar clear %j", (value) => {
    expect(productDraftSchema.parse(draft(kind, value)).settings.communityAvatarUrl).toBeNull();
  });

  it("leaves legacy products without an avatar setting valid", () => {
    expect(productDraftSchema.parse(draft(kind)).settings.communityAvatarUrl).toBeUndefined();
  });

  it.each([
    "javascript:alert(1)",
    "data:image/png;base64,AA==",
    "file:///tmp/private.png",
    "https://user:password@example.com/avatar.png",
    "https://127.0.0.1/avatar.png",
    "https://localhost/avatar.png",
    `https://example.com/${"x".repeat(2048)}`,
    42,
    [avatar],
    { url: avatar },
  ])("rejects malformed or private avatar input %j before saving", (value) => {
    const result = productDraftSchema.safeParse(draft(kind, value));
    expect(result.success).toBe(false);
  });

  it("projects only safe public branding and public offer fields", () => {
    const result = sanitizeCommerceSettingsForPublic(kind, {
      communityAvatarUrl: `  ${avatar}  `,
      benefits: ["Weekly conversations"],
      welcomeMessage: "member-only-welcome",
      rules: "moderator-only-guidance",
      allowMemberPosts: false,
      accessToken: "private-access-token",
      privateResources: ["https://private.example/lesson"],
    });
    expect(result.communityAvatarUrl).toBe(avatar);
    expect(result).not.toHaveProperty("welcomeMessage");
    expect(result).not.toHaveProperty("rules");
    expect(result).not.toHaveProperty("allowMemberPosts");
    expect(result).not.toHaveProperty("accessToken");
    expect(result).not.toHaveProperty("privateResources");
    if (kind === "membership") expect(result.benefits).toEqual(["Weekly conversations"]);
  });

  it.each(["javascript:alert(1)", "https://127.0.0.1/private.png", { url: avatar }])(
    "omits unsafe historical avatar values from public DTOs: %j",
    (value) => {
      expect(
        sanitizeCommerceSettingsForPublic(kind, { communityAvatarUrl: value }),
      ).not.toHaveProperty("communityAvatarUrl");
    },
  );
});

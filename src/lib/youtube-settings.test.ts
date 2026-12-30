import { describe, expect, it } from "vitest";
import {
  youtubeSettingsError,
  youtubeTagsLength,
  youtubeUploadMetadata,
  youtubeUploadSettingsSchema,
} from "./youtube-settings";

describe("YouTube upload settings", () => {
  it("omits unselected category, audience, privacy and all other optional settings", () => {
    expect(youtubeUploadMetadata("Title", "Description", {})).toEqual({
      snippet: { title: "Title", description: "Description" },
      status: {},
    });
  });

  it("sends every selected writable upload part and preserves explicit false choices", () => {
    const metadata = youtubeUploadMetadata("Title", "Description", {
      youtubePrivacy: "private",
      tags: ["coding", "creator tools"],
      categoryId: "28",
      defaultLanguage: "en",
      defaultAudioLanguage: "hi",
      selfDeclaredMadeForKids: true,
      containsSyntheticMedia: false,
      hasPaidProductPlacement: true,
      license: "creativeCommon",
      embeddable: false,
      publicStatsViewable: false,
      notifySubscribers: false,
      publishAt: "2027-01-01T10:00:00Z",
      recordingDate: "2026-12-01T00:00:00Z",
      localizations: { hi: { title: "शीर्षक", description: "विवरण" } },
      brandPartner: { channelHandle: "@brand" },
      playlistIds: ["PL123"],
    });
    expect(metadata).toEqual({
      snippet: {
        title: "Title",
        description: "Description",
        tags: ["coding", "creator tools"],
        categoryId: "28",
        defaultLanguage: "en",
        defaultAudioLanguage: "hi",
      },
      status: {
        privacyStatus: "private",
        selfDeclaredMadeForKids: true,
        containsSyntheticMedia: false,
        license: "creativeCommon",
        embeddable: false,
        publicStatsViewable: false,
        publishAt: "2027-01-01T10:00:00Z",
      },
      recordingDetails: { recordingDate: "2026-12-01T00:00:00Z" },
      localizations: { hi: { title: "शीर्षक", description: "विवरण" } },
      paidProductPlacementDetails: { hasPaidProductPlacement: true },
      brandPartner: { channelHandle: "@brand" },
    });
  });

  it("counts tag separators and phrase quotation marks against YouTube's limit", () => {
    expect(youtubeTagsLength(["creator tools", "video"])).toBe(21);
    expect(
      youtubeUploadSettingsSchema.safeParse({ tags: Array(5).fill("x".repeat(100)) }).success,
    ).toBe(false);
    expect(youtubeUploadSettingsSchema.safeParse({ tags: ["x".repeat(101)] }).success).toBe(false);
  });

  it("rejects conflicting native scheduling and incomplete or conflicting translations and brand settings", () => {
    expect(
      youtubeSettingsError({ youtubePrivacy: "public", publishAt: "2027-01-01T10:00:00Z" }),
    ).toMatch(/Private/);
    expect(
      youtubeSettingsError({ localizations: { hi: { title: "Title", description: "" } } }),
    ).toMatch(/language/);
    expect(
      youtubeSettingsError({
        brandPartner: { channelHandle: "@brand" },
        hasPaidProductPlacement: false,
      }),
    ).toMatch(/paid promotion/);
    expect(youtubeSettingsError({ embeddable: "false" })).toBeTruthy();
    expect(youtubeSettingsError({ youtubePrivacy: "members" })).toMatch(/visibility/);
  });
});

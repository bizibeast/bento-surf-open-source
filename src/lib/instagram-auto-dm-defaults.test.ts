import { describe, expect, it } from "vitest";
import {
  instagramConfirmationLabel,
  instagramOpeningReplyText,
} from "./instagram-auto-dm-defaults";

describe("Instagram confirmation prompts for existing rules", () => {
  it("uses YES for the legacy label while retaining the creator's opening copy", () => {
    expect(instagramConfirmationLabel("Send it")).toBe("YES");
    expect(instagramOpeningReplyText("I have your checklist ready.", "Send it")).toBe(
      "I have your checklist ready.\n\nReply YES.",
    );
  });

  it("upgrades the unchanged legacy starter at delivery time", () => {
    expect(
      instagramOpeningReplyText("Thanks for your comment! I have it ready for you.", "Send it"),
    ).toBe("Want the guide? Reply YES.");
  });

  it("does not repeat an existing YES instruction", () => {
    expect(instagramOpeningReplyText("Want the guide? Reply YES.", "YES")).toBe(
      "Want the guide? Reply YES.",
    );
    expect(instagramOpeningReplyText('Reply with "yes" for the guide.', "Send it")).toBe(
      'Reply with "yes" for the guide.',
    );
  });

  it("preserves a creator's custom confirmation label", () => {
    expect(instagramConfirmationLabel("Get guide")).toBe("Get guide");
    expect(instagramOpeningReplyText("Your guide is ready.", "Get guide")).toBe(
      "Your guide is ready.\n\nReply Get guide.",
    );
  });
});

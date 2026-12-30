// Keep the scheduler, automation editor and starter templates in sync.
export const INSTAGRAM_AUTO_DM_DEFAULTS = {
  keyword: "link",
  openingMessage: "Want the guide? Reply YES.",
  replyMessage: "Thanks for commenting! Here is the link you asked for ✨",
  confirmationButtonLabel: "YES",
  publicReplyMessages: ["Sent it to your DMs ✨", "Check your messages 💌", "On its way 🙌"],
  emailPromptMessage: "What’s the best email address to send this to?",
  followPromptMessage: "Follow this account, then tap I’ve followed.",
};

// Saved rules and scheduled posts still contain the previous default. Normalize
// it at delivery time so they get the same reply flow without rewriting their copy.
export function instagramConfirmationLabel(label: string) {
  return label.trim().toLowerCase() === "send it" ? "YES" : label;
}

export function instagramOpeningReplyText(message: string, label: string) {
  const confirmation = instagramConfirmationLabel(label);
  if (
    confirmation.toUpperCase() === "YES" &&
    message === "Thanks for your comment! I have it ready for you."
  ) {
    return INSTAGRAM_AUTO_DM_DEFAULTS.openingMessage;
  }
  if (confirmation.toUpperCase() === "YES" && /\breply\s+(?:with\s+)?["'“‘]*yes\b/i.test(message)) {
    return message;
  }
  return `${message}\n\nReply ${confirmation}.`;
}

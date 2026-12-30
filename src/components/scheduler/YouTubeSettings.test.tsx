import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { YouTubeSettings } from "./YouTubeSettings";
import type { YouTubeUploadSettings } from "@/lib/youtube-settings";
import { saveYouTubeChannelKeywords } from "@/lib/youtube.functions";

vi.mock("@/lib/youtube.functions", () => ({
  getYouTubeOptions: vi.fn(async () => ({
    languages: [{ id: "hi", title: "Hindi" }],
    regions: [{ id: "IN", title: "India" }],
    categories: [{ id: "28", title: "Science & Technology" }],
    playlists: [{ id: "PLcreator", title: "Creator videos" }],
    nextPageToken: null,
    channelKeywords: "creator tools",
    canManage: true,
  })),
  saveYouTubeChannelKeywords: vi.fn(async () => ({ saved: true })),
}));

function Editor() {
  const [value, setValue] = useState<Partial<YouTubeUploadSettings>>({});
  return (
    <>
      <YouTubeSettings
        connectionId="11111111-1111-4111-8111-111111111111"
        value={value}
        onChange={setValue}
      />
      <output data-testid="settings">{JSON.stringify(value)}</output>
    </>
  );
}

describe("YouTube publishing controls", () => {
  it("loads real choices and allows tags, category, audience and explicit false without changing channel settings", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Editor />
      </QueryClientProvider>,
    );
    await screen.findByRole("option", { name: "Science & Technology" });
    fireEvent.change(screen.getByLabelText("YouTube tags"), { target: { value: "creator," } });
    expect(screen.getByLabelText("YouTube tags")).toHaveValue("creator,");
    fireEvent.change(screen.getByLabelText("YouTube tags"), {
      target: { value: "creator, video tips" },
    });
    fireEvent.change(screen.getByLabelText("YouTube category"), { target: { value: "28" } });
    fireEvent.change(screen.getByLabelText("Made for kids"), { target: { value: "true" } });
    fireEvent.change(screen.getByLabelText("Allow embedding"), { target: { value: "false" } });
    const saved = JSON.parse(screen.getByTestId("settings").textContent!);
    expect(saved).toMatchObject({
      tags: ["creator", "video tips"],
      categoryId: "28",
      selfDeclaredMadeForKids: true,
      embeddable: false,
    });
    fireEvent.change(screen.getByLabelText("Made for kids"), { target: { value: "default" } });
    expect(JSON.parse(screen.getByTestId("settings").textContent!)).not.toHaveProperty(
      "selfDeclaredMadeForKids",
    );
    expect(saveYouTubeChannelKeywords).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("YouTube channel keywords"), {
      target: { value: 'creator "video tips"' },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save channel keywords", hidden: true }));
    await waitFor(() =>
      expect(saveYouTubeChannelKeywords).toHaveBeenCalledWith({
        data: {
          connectionId: "11111111-1111-4111-8111-111111111111",
          keywords: 'creator "video tips"',
        },
      }),
    );
  });
});

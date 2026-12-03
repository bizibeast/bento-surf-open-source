import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { type CommerceLesson, commerceProductPublishabilityError } from "@/lib/commerce";
import { uploadFileResult } from "@/lib/upload";
import { CourseLessonEditor } from "./CourseLessonEditor";

vi.mock("@/lib/upload", () => ({ uploadFileResult: vi.fn() }));

describe("video course editor", () => {
  it("creates publishable video lessons, keeps successful uploads on failure and replaces a video in place", async () => {
    let current: CommerceLesson[] = [];
    const busy = vi.fn();
    function Editor() {
      const [lessons, setLessons] = useState<CommerceLesson[]>([]);
      current = lessons;
      return <CourseLessonEditor lessons={lessons} onChange={setLessons} onBusyChange={busy} />;
    }
    const upload = vi.mocked(uploadFileResult);
    upload.mockImplementation(async (file) => ({
      key: `private/users/creator/store/${file.name}`,
      publicUrl: null,
      name: file.name,
      size: file.size,
      mimeType: file.type,
    }));
    render(<Editor />);
    const video = new File(["mp4"], "Getting-started.mp4", { type: "video/mp4" });
    fireEvent.change(screen.getByLabelText("Upload lesson videos"), {
      target: { files: [video, new File(["txt"], "notes.txt")] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose an MP4 or WebM video");
    expect(screen.getByLabelText("Lesson 1 title")).toHaveValue("Getting started");
    expect(upload).toHaveBeenCalledWith(video, "product_file", expect.anything());
    expect(
      commerceProductPublishabilityError({
        kind: "course",
        description: "Learn the basics",
        settings: { lessons: current },
      }),
    ).toBeNull();
    const id = current[0].id;
    const replacement = new File(["webm"], "updated.webm", { type: "video/webm" });
    fireEvent.change(screen.getByLabelText("Choose video for lesson 1"), {
      target: { files: [replacement] },
    });
    expect(await screen.findByText("updated.webm")).toBeVisible();
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      id,
      title: "Getting started",
      contentType: "video",
      video: { mimeType: "video/webm" },
    });
  });
});

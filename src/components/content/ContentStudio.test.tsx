import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContentStudio } from "./ContentStudio";
vi.mock("./StudioCarousel", () => ({ StudioCarousel: () => <div>Carousel canvas</div> }));
vi.mock("./StudioThumbnail", () => ({ StudioThumbnail: () => <div>Thumbnail canvas</div> }));
vi.mock("./StudioVideo", () => ({ StudioVideo: () => <div>Video canvas</div> }));
const props = () => ({
  onToolChange: vi.fn(),
  onAskAgent: vi.fn(),
  onPlanner: vi.fn(),
  onBrain: vi.fn(),
  onRetry: vi.fn(),
  onSaveStyle: vi.fn().mockResolvedValue(undefined),
});
describe("Create studio", () => {
  it("opens the selected tool from its visual card", () => {
    const actions = props();
    render(<ContentStudio {...actions} />);
    fireEvent.click(screen.getByRole("button", { name: /Create a carousel/ }));
    expect(actions.onToolChange).toHaveBeenCalledWith("carousel");
    fireEvent.click(screen.getByRole("button", { name: /Open content planner/ }));
    expect(actions.onPlanner).toHaveBeenCalled();
  });
  it("sends the creative brief to Benny only after the creator chooses to", () => {
    const actions = props();
    render(<ContentStudio {...actions} tool="carousel" />);
    const generate = screen.getByRole("button", { name: "Generate with Benny" });
    expect(generate).toBeDisabled();
    fireEvent.change(screen.getByLabelText("What’s your idea?"), {
      target: { value: "My creative process" },
    });
    fireEvent.change(screen.getByLabelText("Number of slides"), { target: { value: "7" } });
    expect(actions.onAskAgent).not.toHaveBeenCalled();
    fireEvent.click(generate);
    expect(actions.onAskAgent).toHaveBeenCalledWith(
      expect.stringContaining("7-slide instagram carousel"),
    );
  });
  it("keeps a failed style save open so the text can be retried", async () => {
    const actions = props();
    actions.onSaveStyle.mockRejectedValueOnce(new Error("Could not save style"));
    render(<ContentStudio {...actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Add your style" }));
    fireEvent.change(screen.getByLabelText("What makes your content feel like you?"), {
      target: { value: "Editorial, spacious, and blue" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save style to Brain" }));
    await screen.findByRole("alert");
    expect(screen.getByLabelText("What makes your content feel like you?")).toHaveValue(
      "Editorial, spacious, and blue",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save style to Brain" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(actions.onSaveStyle).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "instruction",
        tags: ["visual-style"],
        content: "Editorial, spacious, and blue",
        status: "confirmed",
      }),
    );
  });
});

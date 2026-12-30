import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioCarousel } from "./StudioCarousel";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("carousel studio", () => {
  it("keeps each slide's edits when navigating and adding slides", () => {
    const { rerender } = render(<StudioCarousel count={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit slides" }));
    fireEvent.change(screen.getByLabelText("Slide 1 heading"), {
      target: { value: "A story to remember" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
    fireEvent.change(screen.getByLabelText("Slide 2 body"), {
      target: { value: "A practical idea from my week." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Select slide 1" }));
    expect(screen.getByLabelText("Slide 1 heading")).toHaveValue("A story to remember");
    rerender(<StudioCarousel count={4} />);
    fireEvent.click(screen.getByRole("button", { name: "Select slide 2" }));
    expect(screen.getByLabelText("Slide 2 body")).toHaveValue("A practical idea from my week.");
    fireEvent.click(screen.getByRole("button", { name: "Select slide 4" }));
    expect(screen.getByLabelText("Slide 4 heading")).toHaveValue("Give them a next step.");
    rerender(<StudioCarousel count={2} />);
    expect(screen.getByLabelText("Slide 2 body")).toHaveValue("A practical idea from my week.");
    expect(screen.getByRole("button", { name: "Next slide" })).toBeDisabled();
  });
  it("blocks export when copy exceeds the readable layout limits", () => {
    render(<StudioCarousel count={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit slides" }));
    fireEvent.change(screen.getByLabelText("Slide 1 heading"), {
      target: { value: "A".repeat(100) },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Shorten slide 1");
    expect(screen.getByRole("button", { name: "Export images" })).toBeDisabled();
  });
});

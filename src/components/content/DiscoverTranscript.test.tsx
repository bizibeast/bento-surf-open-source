import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { DiscoverTranscript } from "./DiscoverTranscript";
it("opens the selected video in the rights-gated tool only on request", async () => {
  const url = "https://www.youtube.com/watch?v=abcdefghijk";
  render(<DiscoverTranscript platform="YouTube" url={url} />);
  expect(screen.queryByDisplayValue(url)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Get transcript" }));
  expect(await screen.findByDisplayValue(url, {}, { timeout: 5000 })).toBeVisible();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});
it("does not offer unsupported post links", () => {
  render(<DiscoverTranscript platform="Threads" url="https://www.threads.com/@threads/post/xyz" />);
  expect(screen.queryByRole("button")).toBeNull();
});

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { MetaVisual } from "./MetaVisual";
beforeEach(() => vi.stubGlobal("IntersectionObserver", undefined));
afterEach(() => vi.unstubAllGlobals());
const post = {
  url: "https://www.instagram.com/p/abc123/",
  label: "A tutorial",
  platform: "Instagram",
};
it("lets a visitor navigate actual slides and play a video in place", () => {
  const { container } = render(
    <MetaVisual
      {...post}
      assets={[
        { type: "image", url: "https://s.cdninstagram.com/one.jpg" },
        { type: "video", url: "https://s.cdninstagram.com/two.mp4" },
      ]}
    />,
  );
  expect(screen.getByRole("img")).toHaveAttribute("src", "https://s.cdninstagram.com/one.jpg");
  fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
  const video = container.querySelector("video")!;
  expect(video).toHaveAttribute("controls");
  expect(video).toHaveAttribute("src", "https://s.cdninstagram.com/two.mp4");
  const play = vi.spyOn(video, "play").mockResolvedValue(undefined);
  fireEvent.click(screen.getByRole("button", { name: "Play video" }));
  expect(play).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Previous slide" }));
  expect(container.querySelector("video")).toBeNull();
});
it("uses the official Instagram embed when a CDN link expires", () => {
  const { container } = render(
    <MetaVisual {...post} assets={[{ type: "video", url: "https://s.cdninstagram.com/a.mp4" }]} />,
  );
  fireEvent.error(container.querySelector("video")!);
  expect(container.querySelector("iframe")?.src).toContain("instagram.com/p/abc123/embed");
  expect(screen.queryByRole("button", { name: "Play video" })).toBeNull();
});
it("swipes through images without stealing vertical scrolling", () => {
  render(
    <MetaVisual
      {...post}
      assets={[
        { type: "image", url: "https://s.cdninstagram.com/one.jpg" },
        { type: "image", url: "https://s.cdninstagram.com/two.jpg" },
      ]}
    />,
  );
  const image = screen.getByRole("img");
  fireEvent.touchStart(image, { touches: [{ clientX: 200, clientY: 22 }] });
  fireEvent.touchEnd(image, { changedTouches: [{ clientX: 120, clientY: 200 }] });
  expect(screen.getByRole("img")).toHaveAttribute("src", "https://s.cdninstagram.com/one.jpg");
  fireEvent.touchStart(image, { touches: [{ clientX: 200, clientY: 22 }] });
  fireEvent.touchEnd(image, { changedTouches: [{ clientX: 110, clientY: 28 }] });
  expect(screen.getByRole("img")).toHaveAttribute("src", "https://s.cdninstagram.com/two.jpg");
});

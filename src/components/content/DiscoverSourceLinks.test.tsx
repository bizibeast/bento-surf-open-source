import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { DiscoverSourceLinks, TikTokCreators } from "./DiscoverSourceLinks";
it("uses bounded official Page embeds and keeps them outside the ranked post list", () => {
  render(<DiscoverSourceLinks interests={["video", "ai"]} platform="Facebook" loading={false} />);
  const src = new URL(screen.getByTitle("Adobe Video Facebook timeline").getAttribute("src")!);
  expect(src.origin + src.pathname).toBe("https://www.facebook.com/plugins/page.php");
  expect(src.searchParams.get("tabs")).toBe("timeline");
  expect(src.searchParams.get("href")).toBe("https://www.facebook.com/adobevideo/");
  expect(screen.queryByRole("article")).toBeNull();
});

it("supplements sparse TikTok feeds with distinct interest-matched creator embeds", () => {
  render(<TikTokCreators interests={["video", "ai", "distribution"]} shown={["rileybrown.ai"]} />);
  expect(screen.getAllByTitle(/^TikTok videos/)).toHaveLength(3);
  expect(screen.queryByTitle("TikTok videos by @rileybrown.ai")).toBeNull();
  expect(screen.getByTitle("TikTok videos by @jordi.koalitic")).toHaveAttribute(
    "src",
    "https://www.tiktok.com/embed/@jordi.koalitic",
  );
});

it("keeps creator names without loading unavailable players in India", () => {
  const { container } = render(<TikTokCreators interests={["ai"]} shown={[]} restricted />);
  expect(container.querySelector("iframe")).toBeNull();
  expect(container.textContent).toContain("@matty_mctech");
});

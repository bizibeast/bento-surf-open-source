import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiscoverCreators } from "./DiscoverCreators";
import { findDiscoverFacebookPages } from "@/lib/content-discovery.functions";

vi.mock("@/lib/content-discovery.functions", () => ({ findDiscoverFacebookPages: vi.fn() }));

it("tracks the chosen Facebook Page by ID only after the user confirms", async () => {
  const user = userEvent.setup();
  const onTrack = vi.fn().mockResolvedValue(undefined);
  const profileUrl = "https://www.facebook.com/profile.php?id=987";
  vi.mocked(findDiscoverFacebookPages).mockResolvedValue([
    { id: "987", name: "Studio", profileUrl },
  ]);
  render(
    <DiscoverCreators
      items={[]}
      creators={[]}
      now={new Date()}
      search=""
      platform="all"
      onOpen={vi.fn()}
      onTrack={onTrack}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Add creator" }));
  await user.type(screen.getByLabelText("Find a Facebook Page"), "Studio");
  await user.click(screen.getByRole("button", { name: "Search Pages" }));
  await user.click(await screen.findByRole("button", { name: "Studio · 987" }));
  expect(screen.getByLabelText("Profile URL")).toHaveValue(profileUrl);
  expect(onTrack).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Track creator" }));
  expect(onTrack).toHaveBeenCalledWith({ name: "Studio", profileUrl, topics: "" });
});

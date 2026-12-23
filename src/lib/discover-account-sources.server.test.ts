import { it, expect } from "vitest";
import { discoverTag, personalDiscoverPosts } from "./discover-account-sources.server";
it("only maps a bounded set of public subjects, never private prose", async () => {
  expect(discoverTag(["ai building", "distribution"])).toBe("aitools");
  expect(discoverTag(["private internal note"])).toBeNull();
  expect(await personalDiscoverPosts("other", "owner", ["ai"])).toEqual([]);
});

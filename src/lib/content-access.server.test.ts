import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requirePlanEntitlement: vi.fn() }));

vi.mock("./plan.server", () => ({
  requirePlanEntitlement: mocks.requirePlanEntitlement,
}));

import { requireContentWorkspace, requireCreatorMemory } from "./content-access.server";

beforeEach(() => vi.resetAllMocks());

it("requires Brain access for the AI workspace", async () => {
  mocks.requirePlanEntitlement.mockResolvedValue("creator");
  await expect(requireContentWorkspace("creator-id")).resolves.toBe("creator");
  expect(mocks.requirePlanEntitlement).toHaveBeenCalledWith(
    "creator-id",
    "brain",
    "Creator+ is retired. Choose Creator and use ChatGPT or Claude, or connect your own API key.",
  );
});

it("allows Discover through its independent Creator entitlement", async () => {
  mocks.requirePlanEntitlement.mockResolvedValue("creator");
  await requireContentWorkspace("creator-id", "discover");
  expect(mocks.requirePlanEntitlement).toHaveBeenCalledWith(
    "creator-id",
    "discover",
    "Discover is included with the Creator plan. Upgrade to continue.",
  );
});

it("preserves the plan gate rejection", async () => {
  mocks.requirePlanEntitlement.mockRejectedValue(new Error("Upgrade"));
  await expect(requireContentWorkspace("store-id")).rejects.toThrow("Upgrade");
});

it("opens saved memory on Creator without granting managed inference", async () => {
  await requireCreatorMemory("creator-id");
  expect(mocks.requirePlanEntitlement).toHaveBeenCalledWith(
    "creator-id",
    "discover",
    expect.any(String),
  );
  expect(mocks.requirePlanEntitlement).not.toHaveBeenCalledWith(
    "creator-id",
    "brain",
    expect.any(String),
  );
});

import { expect, it } from "vitest";
import { plannerDetails, plannerDetailsSchema, plannerSummary } from "./content-planner";
import type { BrainItem } from "./content-brain";
const idea = (id: string, plan: object): BrainItem => ({
  id,
  kind: "inspiration",
  title: id,
  content: id,
  status: "confirmed",
  provenance: "creator",
  locked: false,
  sourceUrl: null,
  sourceRef: null,
  createdAt: "2026-12-10T00:00:00Z",
  updatedAt: "2026-12-10T00:00:00Z",
  planner: plannerDetailsSchema.parse(plan),
});
it("keeps existing ideas usable and validates dates, platforms and research links", () => {
  expect(plannerDetails()).toMatchObject({
    stage: "idea",
    plannedDate: null,
    research: { references: [] },
  });
  for (const patch of [
    { plannedDate: "2026-02-30" },
    { platforms: ["unsupported"] },
    { research: { references: [{ url: "javascript:alert(1)" }] } },
  ])
    expect(plannerDetailsSchema.safeParse(patch).success).toBe(false);
  expect(plannerDetailsSchema.parse({ plannedDate: "2028-02-29" }).plannedDate).toBe("2028-02-29");
});
it("separates planning completion from publishing and uses workspace dates", () => {
  const ideas = [
    idea("today", {
      plannedDate: "2026-12-11",
      format: "video",
      platforms: ["youtube"],
      stage: "ready",
      pillar: "educate",
    }),
    idea("overdue", { plannedDate: "2026-12-10" }),
    idea("done", { stage: "done", plannedDate: "2026-12-01" }),
    idea("future", { plannedDate: "2026-12-18" }),
  ];
  const report = plannerSummary(ideas, [], new Date("2026-12-10T23:30:00Z"), "Asia/Kolkata");
  expect(report.today).toBe("2026-12-11");
  expect(report.due.map((item) => item.id)).toEqual(["today"]);
  expect(report.ready).toHaveLength(1);
  expect(report.published).toHaveLength(0);
  expect(report.active).toHaveLength(3);
  expect(report.issues.find((item) => item.idea.id === "overdue")?.reasons).toContain(
    "Past its planned date",
  );
  expect(report.issues.some((item) => item.idea.id === "done")).toBe(false);
  expect(report.mix.find((item) => item.pillar === "educate")?.count).toBe(1);
});

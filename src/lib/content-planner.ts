import { z } from "zod";
import type { BrainItem } from "./content-brain";
import type { SchedulerPost } from "./social-scheduler";

export const PLANNER_STAGES = {
  idea: "Idea",
  researching: "Researching",
  scripting: "Scripting",
  ready: "Ready to film",
  filming: "Filming",
  editing: "Editing",
  review: "Review",
  done: "Done",
} as const;
export const PLANNER_FORMATS = ["unspecified", "video", "carousel", "image", "text"] as const;
export const PLANNER_PILLARS = [
  "unspecified",
  "educate",
  "inspire",
  "entertain",
  "community",
  "promote",
] as const;
export const PLANNER_PLATFORMS = [
  "instagram",
  "tiktok",
  "youtube",
  "twitter",
  "linkedin",
  "facebook",
  "threads",
] as const;
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(value + "T12:00:00Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Choose a valid date.");
export const plannerDetailsSchema = z
  .object({
    stage: z
      .enum(
        Object.keys(PLANNER_STAGES) as [
          keyof typeof PLANNER_STAGES,
          ...Array<keyof typeof PLANNER_STAGES>,
        ],
      )
      .default("idea"),
    plannedDate: date.nullable().default(null),
    format: z.enum(PLANNER_FORMATS).default("unspecified"),
    priority: z.enum(["low", "medium", "high"]).default("medium"),
    platforms: z.array(z.enum(PLANNER_PLATFORMS)).max(7).default([]),
    pillar: z.enum(PLANNER_PILLARS).default("unspecified"),
    hook: z.string().trim().max(500).default(""),
    research: z
      .object({
        shortlist: z.string().max(6000).default(""),
        hooks: z.string().max(6000).default(""),
        references: z
          .array(
            z
              .object({
                url: z
                  .string()
                  .url()
                  .max(2000)
                  .refine((value) => /^https?:\/\//i.test(value)),
                note: z.string().max(1000).default(""),
              })
              .strict(),
          )
          .max(20)
          .default([]),
        notes: z.string().max(12000).default(""),
      })
      .strict()
      .default({ shortlist: "", hooks: "", references: [], notes: "" }),
  })
  .strict();
export type PlannerDetails = z.infer<typeof plannerDetailsSchema>;
export const plannerDetails = (item?: Pick<BrainItem, "planner">): PlannerDetails => {
  const parsed = plannerDetailsSchema.safeParse(item?.planner || {});
  return parsed.success ? parsed.data : plannerDetailsSchema.parse({});
};
export const plannerDay = (value: Date | string, timezone = "UTC") =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
export function plannerSummary(
  ideas: BrainItem[],
  posts: SchedulerPost[],
  now = new Date(),
  timezone = "UTC",
) {
  const today = plannerDay(now, timezone);
  const end = new Date(today + "T12:00:00Z");
  end.setUTCDate(end.getUTCDate() + 6);
  const until = end.toISOString().slice(0, 10);
  const active = ideas.filter((idea) => plannerDetails(idea).stage !== "done");
  const due = active.filter((idea) => {
    const day = plannerDetails(idea).plannedDate;
    return day && day >= today && day <= until;
  });
  const issues = active.flatMap((idea) => {
    const plan = plannerDetails(idea);
    const reasons = [
      ...(plan.plannedDate && plan.plannedDate < today ? ["Past its planned date"] : []),
      ...(!plan.platforms.length ? ["Choose a platform"] : []),
      ...(plan.format === "unspecified" ? ["Choose a format"] : []),
    ];
    return reasons.length ? [{ idea, reasons }] : [];
  });
  const mix = PLANNER_PILLARS.map((pillar) => ({
    pillar,
    count: active.filter((idea) => plannerDetails(idea).pillar === pillar).length,
  }));
  return {
    today,
    until,
    active,
    due,
    issues,
    mix,
    ready: active.filter((idea) => plannerDetails(idea).stage === "ready"),
    scheduled: posts.filter((post) => ["scheduled", "publishing"].includes(post.status)),
    published: posts.filter((post) => post.status === "published"),
    failed: posts.filter((post) => ["failed", "partially_failed"].includes(post.status)),
  };
}

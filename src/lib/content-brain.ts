import { z } from "zod";
import { SOCIAL_PROVIDERS, type SocialProvider } from "./social-scheduler";
import { isValidTimeZone } from "./timezones";
import { parsePublicHttpUrl } from "./safe-url";
import { isTrustedBrainItem, type BrainEvidenceReceipt } from "./content-brain-evidence";
import type { PlannerDetails } from "./content-planner";
export { isTrustedBrainItem } from "./content-brain-evidence";

export const STRATEGY_PLATFORMS = [
  "twitter",
  "linkedin",
  "instagram",
  "facebook",
  "threads",
  "tiktok",
  "youtube",
] as const;
export type StrategyPlatform = (typeof STRATEGY_PLATFORMS)[number];

export const CONTENT_BRAIN_KINDS = [
  "profile",
  "instruction",
  "strategy",
  "story",
  "inspiration",
  "file",
  "photo",
  "link",
] as const;

export type ContentBrainKind = (typeof CONTENT_BRAIN_KINDS)[number];
export type BrainItemStatus = "suggested" | "confirmed";
export type BrainItemProvenance = "creator" | "social_post" | "agent_chat" | "file" | "link";

const platformFrequenciesSchema = z
  .record(z.string(), z.number().int().min(0).max(21))
  .superRefine((value, context) => {
    for (const provider of Object.keys(value)) {
      if (!(SOCIAL_PROVIDERS as readonly string[]).includes(provider)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [provider],
          message: "Choose a supported social platform.",
        });
      }
    }
  });

export const contentProfileSchema = z.object({
  goal: z.enum(["consistent_publishing", "reach_growth"]).default("consistent_publishing"),
  nicheKeywords: z
    .array(z.string().trim().min(1).max(80))
    .max(20)
    .default([])
    .transform((keywords) => [...new Set(keywords.map((keyword) => keyword.toLowerCase()))]),
  language: z.string().trim().min(2).max(12).default("en"),
  region: z.string().trim().min(2).max(32).default("global"),
  timezone: z.string().trim().min(1).max(100).default("UTC").refine(isValidTimeZone, {
    message: "Choose a valid timezone.",
  }),
  platformFrequencies: platformFrequenciesSchema.default({}),
});

const safeSourceUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2_000)
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "https:" || protocol === "http:";
    } catch {
      return false;
    }
  }, "Use an HTTP or HTTPS source URL.");

export const brainItemInputSchema = z.object({
  id: z.string().uuid().optional(),
  kind: z.enum(CONTENT_BRAIN_KINDS),
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(20_000),
  provenance: z.enum(["creator", "social_post", "agent_chat", "file", "link", "integration"]),
  sourceUrl: safeSourceUrlSchema.nullable().optional(),
  sourceRef: z.string().trim().max(500).nullable().optional(),
  status: z.enum(["suggested", "confirmed"]).default("suggested"),
  locked: z.boolean().default(false),
  tags: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
});

export type ContentProfile = z.infer<typeof contentProfileSchema>;
export type BrainItemInput = z.infer<typeof brainItemInputSchema>;

export type BrainItem = BrainItemInput & {
  planner?: PlannerDetails;
  id: string;
  sourceUrl: string | null;
  sourceRef: string | null;
  createdAt: string;
  updatedAt: string;
  evidenceVerification?: BrainEvidenceReceipt | null;
};

export type BrainSuggestion = Omit<
  BrainItemInput,
  "id" | "status" | "locked" | "sourceUrl" | "sourceRef"
> & {
  sourceUrl?: string | null;
  sourceRef?: string | null;
  evidence?: Array<{ sourceRef: string; quote: string }>;
  evidenceVerification?: BrainEvidenceReceipt;
};

/** Structural citation check; semantic claim approval is performed independently on the server. */
export function sourceBackedBrainItems(
  posts: Array<Record<string, unknown>>,
  generated: BrainSuggestion[],
) {
  const byRef = new Map(posts.map((post) => [`${post.provider}:${post.remote_post_id}`, post]));
  return generated.flatMap((item) => {
    const post = byRef.get(item.sourceRef || "");
    if (
      !post ||
      !item.evidence?.length ||
      !item.evidence.some((evidence) => evidence.sourceRef === item.sourceRef) ||
      item.evidence.some(
        (evidence) =>
          evidence.quote.trim().length < 8 ||
          !byRef.has(evidence.sourceRef) ||
          !String(byRef.get(evidence.sourceRef)?.caption || "").includes(evidence.quote),
      )
    )
      return [];
    const sourceUrl = parsePublicHttpUrl(post.remote_post_url, { requireHttps: true })
      ? String(post.remote_post_url)
      : null;
    return [{ ...item, sourceUrl, provenance: "social_post" as const }];
  });
}

export function completeContentStrategy(content: string) {
  const sections = [
    "Strategic Goal",
    "Target Audience",
    "Content Pillars",
    "Posting Rhythm",
    "Notes",
  ];
  if (!sections.every((section) => new RegExp(`^#{1,3} ${section}\\s*$`, "mi").test(content)))
    return false;
  const pillars = [...content.matchAll(/^###\s+(\d{1,3})%\s+.+$/gm)];
  return (
    pillars.length >= 2 &&
    pillars.reduce((sum, match) => sum + Number(match[1]), 0) === 100 &&
    ["Core Message", "What I Share", "Why It Matters"].every(
      (label) => content.split(label).length - 1 >= pillars.length,
    )
  );
}

export function buildContentStrategy(
  platform: StrategyPlatform,
  profile: ContentProfile,
  items: readonly BrainItem[],
  options: { pendingSourceReview?: boolean } = {},
) {
  const niche = profile.nicheKeywords.join(", ") || "your work and areas of expertise";
  const cadence = profile.platformFrequencies[platform] ?? 3;
  const confirmed = items.filter(
    (item) =>
      isTrustedBrainItem(item) ||
      (options.pendingSourceReview === true && item.status === "suggested"),
  );
  const rules = confirmed
    .filter((item) => item.kind === "instruction")
    .map((item) => item.content)
    .join("\n\n");
  const stories = confirmed
    .filter((item) => item.kind === "story")
    .slice(0, 8)
    .map((item) => `- ${item.title}`)
    .join("\n");
  return `# Creator Content Strategy - One-Pager

## Strategic Goal
${profile.goal === "reach_growth" ? "Grow qualified reach and build trust with the right audience." : "Publish consistently and learn which ideas build lasting trust."}

## Target Audience
**Primary:** People interested in ${niche} who value lessons from real work.

**Secondary:** Practitioners and collaborators looking for useful, specific examples.

**Positioning Line:** Share the decisions, proof, and tradeoffs behind your work. Refresh from your posts to tailor this draft to your actual audience.

## Content Pillars
### ${platform === "twitter" ? "45% Opinion and lessons" : "45% Practical lessons and distribution"}
**Core Message:** Make one useful point grounded in experience.

**What I Share:** Decisions, experiments, and lessons about ${niche}.

**Why It Matters:** Readers can apply a concrete lesson to their own work.

### 20% Product and building
**Core Message:** Explain the choices behind what you are building.

**What I Share:** Actual work, tradeoffs, and customer learning.

**Why It Matters:** Showing the process earns trust.

### 20% Personal proof and lived examples
**Core Message:** Lead with what really happened.

**What I Share:** Confirmed stories and evidence from my Brain.

**Why It Matters:** Specific examples make a lesson credible.

### 15% Niche observations
**Core Message:** Add a useful perspective to cited developments.

**What I Share:** Current news about ${niche}, with source links.

**Why It Matters:** Help the audience understand what changes for them.

## Posting Rhythm
**Cadence:** ${cadence === 0 ? "Publishing is paused for this platform." : `Prepare ${cadence} posts per week.`}

**Formats:** ${platform === "twitter" ? "Short observations, opinion posts, build updates, and occasional threads." : "Story-led posts, useful frameworks, and practical carousels."}

**Windows:** Follow the actual posting schedule in ${profile.timezone}. Check existing posts before proposing a slot.

## Notes
**What I Lean Into:**
- Story-first structure: open with a moment or tension before the lesson.
- Concrete proof and direct, specific language.

${rules}

**What I Avoid:**
- Inventing events, metrics, client names, or results.
- Generic advice, corporate language, and repeating the same hook.

${stories ? `**Stories to Draw From:**\n${stories}` : "Build your Brain from your posts to add source-backed stories."}`;
}

export function profileDocuments(items: readonly BrainItem[]) {
  const profiles = items.filter((item) => item.kind === "profile");
  const isHuman = (item: BrainItem) =>
    /^(my human(?: profile)?|human profile|about me|my profile)$/i.test(item.title.trim());
  const canonical = profiles
    .filter(isHuman)
    .sort(
      (a, b) =>
        Number(b.provenance === "creator") - Number(a.provenance === "creator") ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const human =
    canonical.find((item) => /^(my human|summary|about me)$/i.test(item.title.trim())) ||
    canonical[0];
  const body = (item: BrainItem) =>
    item.content.replace(/^#{1,3}\s+(?:my human(?: profile)?|human profile)\s*\n+/i, "").trim();
  const seen = new Set(human ? [body(human)] : []);
  const details = canonical.filter((item) => item.id !== human?.id && !seen.has(body(item)));
  details.forEach((item) => seen.add(body(item)));
  const memories = profiles.filter((item) => {
    if (item.id === human?.id || seen.has(body(item))) return false;
    seen.add(body(item));
    return true;
  });
  return { human, humanContent: human ? body(human) : "", details, memories };
}

/** Remove a repeated document title while keeping all substantive text editable. */
export function brainDocumentBody(content: string, title: string) {
  const lines = content.trim().split("\n");
  const normalize = (value: string) =>
    value
      .replace(/^#{1,6}\s+/, "")
      .replace(/\*\*/g, "")
      .trim()
      .toLowerCase();
  while (lines.length && (!lines[0].trim() || normalize(lines[0]) === normalize(title)))
    lines.shift();
  return lines.join("\n").trim();
}

export function writingVoiceDocument(items: readonly BrainItem[]) {
  const voices = items.filter(
    (item) =>
      item.kind === "instruction" && /^writing voice(?: instructions?)?$/i.test(item.title.trim()),
  );
  const canonical = voices.find((item) => item.tags?.includes("canonical-voice"));
  const primary = canonical || voices[0];
  const content = canonical
    ? brainDocumentBody(canonical.content, canonical.title)
    : [...new Set(voices.map((item) => brainDocumentBody(item.content, item.title)))].join("\n\n");
  return { primary, content, others: items.filter((item) => !voices.includes(item)) };
}

export function contentTopics(profile: ContentProfile, items: readonly BrainItem[]) {
  const override = (section: "pillars" | "other") => {
    const item = items.find(
      (entry) =>
        entry.sourceRef === `benny:topics:${section}:v1` &&
        entry.provenance === "creator" &&
        entry.status === "confirmed",
    );
    return item
      ? item.content
          .split("\n")
          .filter((line) => line.trim() && !/^#{1,6}\s/.test(line))
          .map((line) => line.replace(/^\s*[-*•]\s+/, "").trim())
          .filter(Boolean)
      : undefined;
  };
  const distinct = (values: string[]) =>
    [...new Map(values.map((value) => [value.trim().toLowerCase(), value.trim()])).values()].filter(
      Boolean,
    );
  const pillars = distinct(
    items
      .filter((item) => item.kind === "strategy")
      .flatMap((item) =>
        [...item.content.matchAll(/^###\s+(?:\d+%\s+)(.+)$/gm)].map((match) =>
          match[1].replace(/\*\*/g, ""),
        ),
      ),
  ).slice(0, 8);
  const counts = new Map<string, number>();
  for (const item of items.filter((item) => ["story", "strategy"].includes(item.kind))) {
    for (const tag of item.tags || [])
      if (!/^(story|strategy|profile|writing style|skill)$/i.test(tag))
        counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  const learned = [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
  const primary = pillars.length ? pillars : learned.slice(0, 6);
  return {
    pillars: override("pillars") ?? primary,
    other:
      override("other") ??
      distinct(learned)
        .filter((tag) => !primary.some((pillar) => pillar.toLowerCase() === tag.toLowerCase()))
        .slice(0, 20),
    interests: profile.nicheKeywords,
  };
}

export function groupBrainItems(items: readonly BrainItem[]) {
  const groups = Object.fromEntries(
    CONTENT_BRAIN_KINDS.map((kind) => [kind, [] as BrainItem[]]),
  ) as unknown as Record<ContentBrainKind, BrainItem[]>;
  for (const item of items) groups[item.kind].push(item);
  return groups;
}

function normalized(value: string | null | undefined) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function topicKey(item: Pick<BrainItemInput, "kind" | "title">) {
  return `${item.kind}:${normalized(item.title)}`;
}

function sourceKey(item: Pick<BrainItemInput, "kind" | "title" | "sourceRef">) {
  return `${topicKey(item)}:${normalized(item.sourceRef)}`;
}

export function mergeBrainSuggestions(
  existing: readonly BrainItem[],
  candidates: readonly BrainSuggestion[],
) {
  const protectedTopics = new Set(
    existing
      .filter((item) => item.locked || item.status === "confirmed")
      .map((item) => topicKey(item)),
  );
  const seen = new Set(existing.map((item) => sourceKey(item)));
  const suggestions: BrainSuggestion[] = [];
  for (const candidate of candidates) {
    const parsed = brainItemInputSchema.parse({ ...candidate, status: "suggested", locked: false });
    const key = sourceKey(parsed);
    if (protectedTopics.has(topicKey(parsed)) || seen.has(key)) continue;
    seen.add(key);
    suggestions.push(candidate);
  }
  return { kept: [...existing], suggestions };
}

export function brainItemFromRow(row: {
  id: string;
  kind: string;
  title: string;
  content: string;
  provenance: string;
  source_url: string | null;
  source_ref: string | null;
  status: string;
  locked: boolean;
  created_at: string;
  updated_at: string;
  tags?: string[];
  evidence_verification?: BrainEvidenceReceipt | null;
  planner?: PlannerDetails;
}): BrainItem {
  return {
    id: row.id,
    kind: row.kind as ContentBrainKind,
    title: row.title,
    content: row.content,
    provenance: row.provenance as BrainItemProvenance,
    sourceUrl: row.source_url,
    sourceRef: row.source_ref,
    status:
      row.status === "confirmed" && !isTrustedBrainItem(row)
        ? "suggested"
        : (row.status as BrainItemStatus),
    locked: row.locked,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tags: row.tags || [],
    evidenceVerification: row.evidence_verification || null,
    ...(row.planner ? { planner: row.planner } : {}),
  };
}

export function contentProfileFromRow(row: {
  goal: string;
  niche_keywords: string[];
  language: string;
  region: string;
  timezone: string;
  platform_frequencies: unknown;
}): ContentProfile {
  return contentProfileSchema.parse({
    goal: row.goal,
    nicheKeywords: row.niche_keywords,
    language: row.language,
    region: row.region,
    timezone: row.timezone,
    platformFrequencies: row.platform_frequencies,
  });
}

export function contentProfileToRow(profile: ContentProfile) {
  return {
    goal: profile.goal,
    niche_keywords: profile.nicheKeywords,
    language: profile.language,
    region: profile.region,
    timezone: profile.timezone,
    platform_frequencies: profile.platformFrequencies as Partial<Record<SocialProvider, number>>,
  };
}

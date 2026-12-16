import type { SocialContentInsight } from "./social-content-insights.server";
export type ContentSignal = {
  id: string;
  title: string;
  direction: "working" | "not_working";
  provider: string;
  connectionId: string;
  metric: "views" | "impressions" | "engagements";
  median: number;
  baseline: number;
  change: number;
  count: number;
  comparisonCount: number;
  posts: SocialContentInsight[];
  nextStep: string;
};
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b),
    middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const valid = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
/** Descriptive comparisons only: same account, same metric, current report cohort.
 * Fresh posts are excluded, and each side needs three samples. Never invent
 * semantic reasons or mix cross-platform view/engagement definitions. */
export function contentSignals(content: SocialContentInsight[], now = new Date()): ContentSignal[] {
  const accounts = new Map<string, SocialContentInsight[]>();
  const seen = new Set<string>();
  for (const post of content) {
    const time = Date.parse(post.publishedAt),
      key = `${post.connectionId}:${post.remotePostId}`;
    if (!Number.isFinite(time) || now.getTime() - time < 2 * 86400000 || seen.has(key)) continue;
    seen.add(key);
    accounts.set(post.connectionId, [...(accounts.get(post.connectionId) || []), post]);
  }
  const signals: ContentSignal[] = [];
  for (const [connectionId, posts] of accounts) {
    const metric = (["views", "impressions", "engagements"] as const).find(
      (key) => posts.filter((post) => valid(post[key])).length >= Math.max(6, posts.length * 0.8),
    );
    if (!metric) continue;
    const comparable = posts.filter((post) => valid(post[metric]));
    const features = [
      ...(["video", "carousel", "image", "text"] as const).map((type) => ({
        id: type,
        title: {
          video: "Video posts",
          carousel: "Carousels",
          image: "Image posts",
          text: "Text posts",
        }[type],
        matches: (post: SocialContentInsight) => post.contentType === type,
      })),
      {
        id: "question",
        title: "Openers with a question",
        matches: (post: SocialContentInsight) => /^[^\n.!]{1,180}\?/.test(post.caption || ""),
      },
      {
        id: "how-to",
        title: "“How to” openers",
        matches: (post: SocialContentInsight) => /^how to\b/i.test((post.caption || "").trim()),
      },
      {
        id: "numbered",
        title: "Number-led openers",
        matches: (post: SocialContentInsight) => /^\d+\s+\S/.test((post.caption || "").trim()),
      },
    ];
    const used = new Set<string>();
    for (const feature of features) {
      const group = comparable.filter(feature.matches),
        rest = comparable.filter((post) => !feature.matches(post));
      if (group.length < 3 || rest.length < 3) continue;
      const value = median(group.map((post) => post[metric]!)),
        baseline = median(rest.map((post) => post[metric]!));
      if (baseline <= 0) continue;
      const change = (value - baseline) / baseline;
      if (Math.abs(change) < 0.25) continue;
      const membership = group
        .map((post) => post.remotePostId)
        .sort()
        .join(":");
      if (used.has(membership)) continue;
      used.add(membership);
      signals.push({
        id: `${connectionId}:${feature.id}`,
        title: feature.title,
        direction: change > 0 ? "working" : "not_working",
        provider: group[0].provider,
        connectionId,
        metric,
        median: value,
        baseline,
        change,
        count: group.length,
        comparisonCount: rest.length,
        posts: [...group]
          .sort((a, b) => (change > 0 ? b[metric]! - a[metric]! : a[metric]! - b[metric]!))
          .slice(0, 3),
        nextStep:
          change > 0
            ? "Try another example, keeping the format or opener consistent."
            : "Test a different opener or format, then compare another batch.",
      });
    }
  }
  return signals.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
}

export function publishingRhythm(content: SocialContentInsight[], now = new Date()) {
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 27);
  const dated = content.filter(
    (p) =>
      Date.parse(p.publishedAt) >= start.getTime() && Date.parse(p.publishedAt) <= now.getTime(),
  );
  const days = new Set(dated.map((post) => post.publishedAt.slice(0, 10)));
  const weeks = Array.from({ length: 4 }, (_, i) => {
    const from = new Date(start);
    from.setUTCDate(from.getUTCDate() + i * 7);
    const until = new Date(from);
    until.setUTCDate(until.getUTCDate() + 7);
    return {
      from: from.toISOString().slice(0, 10),
      days: [...days].filter(
        (day) => day >= from.toISOString().slice(0, 10) && day < until.toISOString().slice(0, 10),
      ).length,
    };
  });
  return {
    weeks,
    activeWeeks: weeks.filter((week) => week.days > 0).length,
    activeDays: days.size,
  };
}

export function observedPostingDays(content: SocialContentInsight[], now = new Date()) {
  const grouped = new Map<string, SocialContentInsight[]>();
  for (const post of content) {
    const age = now.getTime() - Date.parse(post.publishedAt);
    if (!Number.isFinite(age) || age < 2 * 86400000) continue;
    const group = grouped.get(post.connectionId) || [];
    if (!group.some((item) => item.remotePostId === post.remotePostId)) group.push(post);
    grouped.set(post.connectionId, group);
  }
  const selected = [...grouped.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .find(([, posts]) => posts.length >= 6);
  if (!selected) return null;
  const [connectionId, posts] = selected;
  const metric = (["views", "impressions", "engagements"] as const).find(
    (key) => posts.filter((p) => valid(p[key])).length >= Math.max(6, posts.length * 0.8),
  );
  if (!metric) return null;
  const days = [1, 2, 3, 4, 5, 6, 0].map((day) => {
    const values = posts
      .filter((post) => new Date(post.publishedAt).getUTCDay() === day && valid(post[metric]))
      .map((post) => post[metric]!);
    return { day, count: values.length, median: values.length >= 3 ? median(values) : null };
  });
  const ranked = days.filter((day) => day.median != null).sort((a, b) => b.median! - a.median!);
  return {
    connectionId,
    provider: posts[0].provider,
    metric,
    days,
    best: ranked.length >= 2 && ranked[0].median! > ranked[1].median! ? ranked[0] : null,
  };
}

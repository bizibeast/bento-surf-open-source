import type { DiscoverRecommendation } from "@/lib/content-discovery.functions";
import { discoverPostKey } from "@/lib/content-discover-identity";
import { isEducator } from "@/lib/discover-people";
import { subjects, type Subject } from "@/lib/discover-interest";
import { creatorKey, platformName } from "./discover-utils";

export function publishedWithin(item: DiscoverRecommendation, days: number, now: Date) {
  if (!days) return true;
  const published = Date.parse(item.sourcePublishedAt || "");
  return (
    Number.isFinite(published) &&
    published <= now.getTime() &&
    published >= now.getTime() - days * 86_400_000
  );
}

/** Rank every distinct post; diversity changes order, never the available inventory. */
export function curateDiscoverPosts(
  items: DiscoverRecommendation[],
  now: Date,
  interests: Subject[] = [],
) {
  const ranked = items
    .map((item) => {
      const age = (now.getTime() - Date.parse(item.sourcePublishedAt || "")) / 86_400_000;
      const recency = Number.isFinite(age) && age >= 0 ? Math.max(0, 30 - age) : 0;
      const metrics = [item.stats?.views, item.stats?.likes].filter(
        (value): value is number => typeof value === "number" && Number.isFinite(value),
      );
      const evidence = Math.min(8, Math.log10(1 + Math.max(0, ...metrics)));
      const lead = (item.title || "") + " " + (item.summary || "").slice(0, 150);
      const theme = interests
        .filter((t) => subjects[t]?.test(lead))
        .sort(
          (a, b) =>
            Number(["growth", "productivity"].includes(b)) -
            Number(["growth", "productivity"].includes(a)),
        );
      return {
        item,
        theme,
        person: isEducator(item.authorUrl),
        recent: publishedWithin(item, 30, now),
        terms: new Set(
          (item.title || "")
            .toLowerCase()
            .match(/[a-z0-9]{5,}/g)
            ?.filter(
              (w) =>
                ![
                  "their",
                  "these",
                  "which",
                  "where",
                  "about",
                  "right",
                  "would",
                  "could",
                  "there",
                  "other",
                  "using",
                  "today",
                  "first",
                  "tools",
                  "video",
                ].includes(w),
            ),
        ),
        score: (item.relevanceScore || 0) + recency + evidence,
        creator:
          item.author?.trim().toLowerCase().replace(/^@/, "") ||
          (item.authorUrl ? creatorKey(item) : "unknown:" + platformName(item)),
        platform: platformName(item).toLowerCase(),
      };
    })
    .sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const remaining = ranked.filter(({ item }) => {
    const key = discoverPostKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const selected: DiscoverRecommendation[] = [];
  const recent: typeof ranked = [];
  const seenAuthors = new Set<string>();
  const covered = new Set<Subject>();
  while (remaining.length) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (let index = 0; index < remaining.length; index++) {
      const candidate = remaining[index];
      // Bounded, local penalties let similarly relevant creators alternate while
      // preserving a strong relevance/freshness advantage over weaker matches.
      const creatorRepeats = recent.filter((item) => item.creator === candidate.creator).length;
      const platformRepeats = recent
        .slice(-3)
        .filter((item) => item.platform === candidate.platform).length;
      // Avoid a whole first screen from one publisher. Weak matches still
      // cannot displace a much more relevant recommendation.
      const similar = recent.some((previous) => {
        const shared = [...previous.terms].filter((word) => candidate.terms.has(word)).length;
        return shared >= 3 && shared / Math.min(previous.terms.size, candidate.terms.size) >= 0.35;
      });
      const opening =
        selected.length < 12 && candidate.recent && (candidate.item.relevanceScore || 0) > 0;
      const newVoice =
        opening && !seenAuthors.has(candidate.creator) && !candidate.creator.startsWith("unknown:");
      const newTheme = candidate.theme.some((t) => !covered.has(t));
      // A practical lesson on habits or deep work shouldn't have to compete
      // with a dozen high-traffic AI launches before the first screen.
      const personalLesson = candidate.theme.some(
        (t) => (t === "growth" || t === "productivity") && !covered.has(t),
      );
      const score =
        candidate.score +
        (personalLesson && newVoice && candidate.person ? 90 : 0) +
        (newVoice ? 100 : 0) +
        (newVoice && candidate.person ? 85 : 0) +
        (opening && newTheme ? 44 : 0) -
        Math.min(creatorRepeats * 35, 60) -
        platformRepeats * 12 -
        (similar ? 48 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    const [next] = remaining.splice(bestIndex, 1);
    selected.push(next.item);
    seenAuthors.add(next.creator);
    // A multi-topic video represents one interest, leaving room for the others.
    const theme = next.theme.find((t) => !covered.has(t));
    if (theme) covered.add(theme);
    recent.push(next);
    if (recent.length > 6) recent.shift();
  }
  return selected;
}

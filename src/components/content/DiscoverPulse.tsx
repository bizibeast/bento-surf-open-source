import { useState } from "react";
import { ArrowRight, Bookmark, Check, Flame, Lightbulb } from "lucide-react";
import { toast } from "sonner";
import type {
  ContentDiscoverData,
  DiscoverRecommendation,
} from "@/lib/content-discovery.functions";
import type { PlannerIdeaInput } from "./PlannerIdeaEditor";
import { plannerDetailsSchema } from "@/lib/content-planner";
import { insightNumber } from "@/lib/social-insights-report";
import { creatorKey, creatorName, platformName } from "./discover-utils";

export function DiscoverPulse({
  items,
  winners,
  onOpen,
  onCreator,
  onPlanIdea,
}: {
  items: DiscoverRecommendation[];
  winners: ContentDiscoverData["winners"];
  onOpen: (item: DiscoverRecommendation) => void;
  onCreator: (item: DiscoverRecommendation) => void;
  onPlanIdea?: (item: PlannerIdeaInput) => Promise<void>;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(() => new Set());
  const trends = items.filter((item) => item.kind === "trend" && !item.savedOnly);
  const ranked = [...trends]
    .filter(
      (item) =>
        typeof item.stats?.views === "number" &&
        Number.isFinite(item.stats.views) &&
        item.stats.views >= 0,
    )
    .sort((a, b) => b.stats!.views! - a.stats!.views!);
  const creators = new Map<
    string,
    { item: DiscoverRecommendation; views: number; posts: number }
  >();
  for (const item of ranked) {
    const key = creatorKey(item);
    if (!key || !item.author) continue;
    const existing = creators.get(key) || { item, views: 0, posts: 0 };
    existing.views += item.stats!.views!;
    existing.posts++;
    creators.set(key, existing);
  }
  const topCreators = [...creators.values()].sort((a, b) => b.views - a.views).slice(0, 5);
  const starters = items
    .filter((item) => !item.savedOnly && (item.angles.length || item.inspiration))
    .slice(0, 3);
  const top = (provider: string) =>
    ranked.find((item) => item.platform?.toLowerCase() === provider);
  const own = [...winners]
    .filter((post) => post.views != null)
    .sort((a, b) => b.views! - a.views!)[0];
  const addIdea = async (item: DiscoverRecommendation) => {
    setPending(item.id);
    try {
      if (!onPlanIdea) return;
      await onPlanIdea({
        title: item.title.slice(0, 160),
        content:
          [item.summary, item.reason, ...item.angles].filter(Boolean).join("\n\n").slice(0, 6000) ||
          item.title,
        planner: plannerDetailsSchema.parse({
          stage: "researching",
          hook: (item.inspiration?.hook || "").slice(0, 500),
          format: ["video", "carousel", "image", "text"].includes(item.mediaType || "")
            ? item.mediaType
            : "unspecified",
          research: {
            references:
              item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)
                ? [{ url: item.sourceUrl, note: item.reason.slice(0, 1000) }]
                : [],
            hooks: item.angles.join("\n").slice(0, 6000),
          },
        }),
      });
      setSaved((previous) => new Set([...previous, item.id]));
      toast.success("Idea and reference saved to your content planner.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "This idea could not be saved.");
    } finally {
      setPending(null);
    }
  };
  return (
    <section className="discover-pulse" aria-label="Trending topics and content opportunities">
      <div className="discover-pulse-title">
        <div>
          <span>
            <Flame size={14} />A LITTLE INSPIRATION, WITH CONTEXT
          </span>
          <h2>Trending topics & your next angle</h2>
        </div>
        <a href="/content?tab=planner">
          Your content planner
          <ArrowRight size={14} />
        </a>
      </div>
      <div className="discover-pulse-stats">
        {[
          { title: "Top TikTok in this set", post: top("tiktok") },
          { title: "Top Instagram in this set", post: top("instagram") },
        ].map(({ title, post }) => (
          <div key={title}>
            <span>{title}</span>
            <strong>{post ? insightNumber(post.stats?.views) : "No data"}</strong>
            <small>
              {post
                ? "Reported views · " + post.title.slice(0, 65)
                : "No measured posts loaded yet"}
            </small>
          </div>
        ))}
        <div>
          <span>Your best imported post</span>
          <strong>{own ? insightNumber(own.views) : "No data"}</strong>
          <small>
            {own ? `${own.provider} · Reported views` : "Connect an account to compare"}
          </small>
        </div>
      </div>
      <div className="discover-topic-grid">
        {starters.length ? (
          starters.map((item) => (
            <article key={item.id}>
              <span className="discover-topic-badge">
                <Lightbulb size={12} />
                {platformName(item)} · Idea to explore
              </span>
              <h3>{item.title}</h3>
              <p>{item.summary}</p>
              <div>
                <strong>Your fit</strong>
                <p>
                  {item.reason ||
                    "Review the source and decide whether this angle fits your audience."}
                </p>
              </div>
              {(item.inspiration?.hook || item.angles[0]) && (
                <blockquote>{item.inspiration?.hook || item.angles[0]}</blockquote>
              )}
              <details>
                <summary>Why it’s in your feed</summary>
                <p>
                  {item.inspiration?.whyNow ||
                    item.reason ||
                    "From your saved Discover recommendations."}
                </p>
                <button onClick={() => onOpen(item)}>
                  Explore the source
                  <ArrowRight size={12} />
                </button>
              </details>
              <button
                className="discover-plan-idea"
                disabled={!onPlanIdea || pending !== null || saved.has(item.id)}
                onClick={() => void addIdea(item)}
              >
                {saved.has(item.id) ? <Check size={13} /> : <Bookmark size={13} />}
                {saved.has(item.id)
                  ? "In your planner"
                  : pending === item.id
                    ? "Saving…"
                    : "Add to content planner"}
              </button>
            </article>
          ))
        ) : (
          <div className="discover-pulse-empty">
            <Lightbulb size={23} />
            <strong>Your next angle has room to grow.</strong>
            <p>
              Follow topics above and refresh Discover. Saved recommendations with hooks and
              supporting sources will appear here.
            </p>
          </div>
        )}
      </div>
      <div className="discover-rankings">
        <section>
          <header>
            <h3>Top posts</h3>
            <span>By reported views</span>
          </header>
          {ranked.slice(0, 5).map((item, index) => (
            <button key={item.id} onClick={() => onOpen(item)}>
              <i>{index + 1}</i>
              <span>
                <strong>{item.title}</strong>
                <small>
                  {platformName(item)} · {creatorName(item)}
                </small>
              </span>
              <b>{insightNumber(item.stats?.views)}</b>
              <ArrowRight size={12} />
            </button>
          ))}
          {!ranked.length && <p>Measured posts from your loaded feed will appear here.</p>}
        </section>
        <section>
          <header>
            <h3>Top creators in this set</h3>
            <span>Views across loaded posts</span>
          </header>
          {topCreators.map(({ item, views, posts }, index) => (
            <button key={creatorKey(item)} onClick={() => onCreator(item)}>
              <i>{index + 1}</i>
              <span>
                <strong>{creatorName(item)}</strong>
                <small>
                  {platformName(item)} · {posts} {posts === 1 ? "post" : "posts"}
                </small>
              </span>
              <b>{insightNumber(views)}</b>
              <ArrowRight size={12} />
            </button>
          ))}
          {!topCreators.length && (
            <p>
              Creators with measured posts will appear here. Open a creator to follow their work.
            </p>
          )}
        </section>
      </div>
      <p className="discover-pulse-footnote">
        A snapshot of your loaded recommendations. View definitions differ by platform; these are
        not global rankings or live hashtag counts.
      </p>
    </section>
  );
}

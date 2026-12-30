import { useState, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import type { DiscoverRecommendation } from "@/lib/content-discovery.functions";
import { publicSourceUrl } from "@/lib/content-source-media";
import { creatorName } from "./discover-utils";

function CreatorPhoto({ post }: { post: DiscoverRecommendation }) {
  const [failed, setFailed] = useState(false);
  const url = publicSourceUrl(post.authorAvatarUrl);
  return url && !failed ? (
    <img src={url} referrerPolicy="no-referrer" onError={() => setFailed(true)} alt="" />
  ) : (
    <span>{creatorName(post).replace(/^@/, "").slice(0, 2).toUpperCase()}</span>
  );
}
export function CreatorStrip({
  posts,
  onOpen,
}: {
  posts: DiscoverRecommendation[];
  onOpen: (post: DiscoverRecommendation) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const seen = new Set<string>();
  const people = posts
    .filter((post) => {
      const name = post.author?.trim().replace(/^@/, "").toLowerCase();
      if (!name || seen.has(name) || post.kind !== "trend") return false;
      seen.add(name);
      return true;
    })
    .slice(0, 30);
  if (people.length < 3) return null;
  const move = (direction: number) =>
    list.current?.scrollBy({ left: direction * list.current.clientWidth * 0.8 });
  return (
    <section className="discover-people" aria-label="Creators in your feed">
      <div className="flex items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold">Creators in your feed</h3>
        {people.length > 6 && (
          <>
            <button aria-label="Previous creators" onClick={() => move(-1)}>
              <ChevronLeft size={16} />
            </button>
            <button aria-label="Next creators" onClick={() => move(1)}>
              <ChevronRight size={16} />
            </button>
          </>
        )}
      </div>
      <div ref={list} className="discover-people-row">
        {people.map((post) => (
          <button
            type="button"
            key={post.id}
            aria-label={"Show posts from " + creatorName(post)}
            onClick={() => onOpen(post)}
          >
            <CreatorPhoto key={post.authorAvatarUrl} post={post} />
            <strong>{creatorName(post)}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}

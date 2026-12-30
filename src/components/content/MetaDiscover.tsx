import { DiscoverTranscript } from "./DiscoverTranscript";
import { ArrowUpRight, Heart, MessageCircle } from "lucide-react";
import { MetaVisual } from "./MetaVisual";
import { ThreadsTrends } from "./ThreadsTrends";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { beginSocialConnection } from "@/lib/social-oauth.functions";
import { lookupMetaPosts, metaDiscoverAccounts } from "@/lib/meta-discover.functions";

export function MetaDiscover({
  platform,
  query,
}: {
  platform: "Threads" | "Instagram";
  query: string;
}) {
  const topic =
    platform === "Instagram" ? query.trim().replace(/^#/, "").replace(/\s+/g, "") : query.trim();
  const invalid = platform === "Instagram" && topic !== "" && !/^[\p{L}\p{N}_]+$/u.test(topic);
  const [selected, setSelected] = useState("");
  const accounts = useQuery({
    queryKey: ["discover-meta-accounts", platform],
    queryFn: () => metaDiscoverAccounts({ data: platform }),
    gcTime: 0,
    retry: false,
  });
  const connectionId = selected || accounts.data?.[0]?.id;
  const provider = platform === "Threads" ? "threads" : "facebook";
  const authorize = useMutation({
    mutationFn: () => beginSocialConnection({ data: { provider, discover: true } }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const search = useMutation({
    mutationFn: (term: string) =>
      lookupMetaPosts({ data: { connectionId, platform, topic: term } }),
    gcTime: 0,
  });
  const current = search.variables === topic;
  if (accounts.isPending) return <p role="status">Loading connected accounts…</p>;
  if (accounts.error)
    return (
      <p role="alert">
        Could not load accounts.{" "}
        <button type="button" onClick={() => void accounts.refetch()}>
          Retry
        </button>
      </p>
    );
  if (!accounts.data) return null;
  return (
    <section className="my-3 text-sm" aria-label={platform + " live results"}>
      <form
        id="discover-live-search"
        className="discover-live-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (connectionId && topic && !invalid && !search.isPending) search.mutate(topic);
        }}
      >
        {connectionId && (
          <>
            <select
              className="rounded-lg border bg-transparent p-2"
              aria-label="Connected account"
              disabled={search.isPending}
              value={connectionId}
              onChange={(e) => {
                setSelected(e.target.value);
                search.reset();
              }}
            >
              {accounts.data.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name || platform}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="discover-live-submit"
              disabled={search.isPending || !topic || invalid}
            >
              {search.isPending ? "Checking…" : "Search " + platform}
            </button>
          </>
        )}
        <button
          type="button"
          className="discover-chip"
          disabled={authorize.isPending || search.isPending}
          onClick={() => authorize.mutate()}
        >
          Authorize {provider === "facebook" ? "Facebook" : "Threads"}
        </button>
        <small>
          {platform === "Instagram"
            ? "Up to 30 unique hashtags per week."
            : "Try @threads for public posts. Keyword search covers your own posts during review."}
        </small>
      </form>
      {invalid && <p role="alert">Use one hashtag with letters, numbers or underscores.</p>}
      {platform === "Threads" && !topic && <ThreadsTrends />}
      {current && search.data?.length ? (
        <p role="status">
          {search.data.length} live {platform} posts
        </p>
      ) : null}
      {((current && search.error) || authorize.error) && (
        <p role="alert">{search.error?.message || authorize.error?.message}</p>
      )}
      {current && search.data?.length === 0 && (
        <p role="status">No public posts returned for this request.</p>
      )}
      {current && search.data?.length ? (
        <ul className="discover-live-grid">
          {search.data.map((post) => (
            <LiveCard key={post.url} platform={platform} post={post} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
type LivePost = Awaited<ReturnType<typeof lookupMetaPosts>>[number];
function LiveCard({ post, platform }: { post: LivePost; platform: string }) {
  const [full, setFull] = useState(false);
  const textOnly =
    platform === "Threads" &&
    !post.media.length &&
    !post.poster &&
    (!post.mediaType || post.mediaType === "text");
  return (
    <li className="discover-card">
      <MetaVisual
        url={post.url}
        label={post.text}
        platform={platform}
        assets={post.media}
        poster={post.poster}
        kind={post.mediaType}
      />
      <div className="discover-live-copy">
        <div className="discover-live-meta">
          {post.avatar && (
            <img
              className="size-8 rounded-full object-cover"
              alt=""
              src={post.avatar}
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.hidden = true;
              }}
            />
          )}
          {post.author && <strong>{post.author}</strong>}
          {post.date && (
            <time dateTime={post.date}>
              {new Date(post.date).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
              })}
            </time>
          )}
          <a
            href={post.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={"Open on " + platform}
          >
            {platform}
            <ArrowUpRight size={14} />
          </a>
        </div>
        {(post.mediaType === "video" || post.media.some((asset) => asset.type === "video")) && (
          <DiscoverTranscript url={post.url} platform={platform} />
        )}
        <p dir="auto" data-full={full} data-text={textOnly && post.text.length < 320}>
          {post.text}
        </p>
        <div className="discover-live-meta">
          {post.likes !== null && (
            <span aria-label={post.likes + " likes"}>
              <Heart size={15} />
              {post.likes.toLocaleString()}
            </span>
          )}
          {post.comments !== null && (
            <span aria-label={post.comments + " comments"}>
              <MessageCircle size={15} />
              {post.comments.toLocaleString()}
            </span>
          )}
          {post.text.length > 65 && (!textOnly || post.text.length >= 320) && (
            <button
              type="button"
              className="ml-auto"
              aria-expanded={full}
              onClick={() => setFull(!full)}
            >
              {full ? "Less" : "Full caption"}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

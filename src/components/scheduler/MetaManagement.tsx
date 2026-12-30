import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { manageMetaPosts, schedulerMetaAccounts } from "@/lib/meta-discover.functions";
import { beginSocialConnection } from "@/lib/social-oauth.functions";
import { toast } from "sonner";

export default function PublishedMetaPosts() {
  const [platform, setPlatform] = useState<Selected["platform"]>("Instagram");
  const [selected, setSelected] = useState("");
  const accounts = useQuery({
    queryKey: ["scheduler-meta-accounts"],
    queryFn: () => schedulerMetaAccounts(),
    gcTime: 0,
    retry: false,
  });
  const provider = platform === "Threads" ? "threads" : "facebook";
  const authorize = useMutation({
    mutationFn: () => beginSocialConnection({ data: { provider, manageMeta: true } }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  if (accounts.error)
    return (
      <p role="alert">
        Could not check publishing accounts.{" "}
        <button type="button" onClick={() => void accounts.refetch()}>
          Retry
        </button>
      </p>
    );
  if (!accounts.data) return null;
  const choices = accounts.data.filter((a) => a.provider === provider);
  const account = choices.find((a) => a.id === selected) || choices[0];
  return (
    <section
      aria-label="Manage published posts"
      className="my-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm"
    >
      <h3 className="mb-3 font-semibold">Manage posts on Meta</h3>
      <div className="flex flex-wrap items-center gap-2">
        {(["Instagram", "Facebook", "Threads"] as const).map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={p === platform}
            className={
              p === platform
                ? "rounded-full bg-slate-900 px-4 py-2 text-white"
                : "rounded-full border px-4 py-2"
            }
            onClick={() => {
              setPlatform(p);
              setSelected("");
              authorize.reset();
            }}
          >
            {p}
          </button>
        ))}
        {account && (
          <select
            aria-label={platform === "Instagram" ? "Linked Facebook Page" : "Publishing account"}
            className="rounded-lg border p-2"
            value={account.id}
            onChange={(e) => setSelected(e.target.value)}
          >
            {choices.map((a) => (
              <option key={a.id} value={a.id}>
                {a.provider_display_name || a.provider_handle}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="text-blue-700 underline"
          disabled={authorize.isPending}
          onClick={() => authorize.mutate()}
        >
          {platform === "Instagram" ? "Authorize Instagram via Facebook" : "Authorize " + platform}
        </button>
      </div>
      {authorize.error && <p role="alert">{authorize.error.message}</p>}
      {account ? (
        <MetaManagement
          key={platform + account.id}
          platform={platform}
          connectionId={account.id}
          name={account.provider_display_name || account.provider_handle}
        />
      ) : (
        <p className="mt-3">
          Connect{" "}
          {platform === "Instagram"
            ? "the Facebook Page linked to your Instagram professional account"
            : platform}{" "}
          to manage published posts.
        </p>
      )}
    </section>
  );
}

type Selected = {
  platform: "Threads" | "Instagram" | "Facebook";
  connectionId: string;
  name: string;
};
type Post = Awaited<ReturnType<typeof manageMetaPosts>>[number];
export function MetaManagement({ platform, connectionId, name }: Selected) {
  const account = { platform, connectionId };
  const [pending, setPending] = useState<Post | null>(null);
  const [active, setActive] = useState("");
  const posts = useMutation({
    mutationFn: () => manageMetaPosts({ data: { ...account, op: { action: "list" } } }),
    gcTime: 0,
    retry: false,
  });
  const replies = useMutation({
    mutationFn: (postId: string) =>
      manageMetaPosts({ data: { ...account, op: { action: "replies", postId } } }),
    gcTime: 0,
    retry: false,
  });
  const remove = useMutation({
    mutationFn: (postId: string) =>
      manageMetaPosts({ data: { ...account, op: { action: "delete", postId, confirmed: true } } }),
    gcTime: 0,
    retry: false,
    onSuccess: () => {
      setActive("");
      setPending(null);
      replies.reset();
      toast.success("Deleted from " + platform);
      posts.mutate();
    },
    onError: () => setPending(null),
  });
  const moderate = useMutation({
    mutationFn: (reply: Post) =>
      manageMetaPosts({
        data: {
          ...account,
          op: { action: "moderate", replyId: reply.id, postId: active, hide: !reply.hidden },
        },
      }),
    gcTime: 0,
    retry: false,
    onSuccess: () => replies.mutate(active),
  });
  const busy = posts.isPending || replies.isPending || remove.isPending || moderate.isPending;
  const failure = remove.error || moderate.error || posts.error || replies.error;
  return (
    <details className="my-4 border-t pt-3">
      <summary className="cursor-pointer font-medium">Manage published {platform} posts</summary>
      <p className="my-2">
        Shows up to 25 recent posts from {name}
        {platform === "Instagram" ? "’s linked Instagram account" : ""}, including posts published
        outside Bento. Your Bento scheduler history stays intact.
      </p>
      <button
        type="button"
        className="rounded-full border border-slate-300 px-4 py-2 font-semibold hover:bg-slate-50"
        disabled={busy}
        onClick={() => {
          setPending(null);
          setActive("");
          moderate.reset();
          remove.reset();
          replies.reset();
          posts.mutate();
        }}
      >
        Load my posts
      </button>
      {busy && <span role="status"> Checking with {platform}…</span>}
      {failure && <p role="alert">{failure.message}</p>}
      {posts.data?.length === 0 && <p>No eligible posts returned.</p>}
      <ul className="divide-y">
        {posts.data?.map((post) => (
          <li className="py-3" key={post.id}>
            <p className="line-clamp-3 break-words">{post.text}</p>
            <div className="my-2 flex flex-wrap items-center gap-3">
              {post.date && <time>{new Date(post.date).toLocaleString()}</time>}
              {post.url && (
                <a href={post.url} target="_blank" rel="noopener noreferrer" className="underline">
                  View original ↗
                </a>
              )}
              {platform === "Threads" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setActive(post.id);
                    moderate.reset();
                    replies.mutate(post.id);
                  }}
                >
                  Show replies
                </button>
              )}
              <button
                type="button"
                className="text-rose-600"
                disabled={busy}
                onClick={() => {
                  remove.reset();
                  setPending(post);
                }}
              >
                Delete from {platform}
              </button>
            </div>
            {pending?.id === post.id && (
              <div
                className="rounded-lg border border-rose-400 p-3"
                role="group"
                aria-label="Confirm deletion"
              >
                <p>
                  Delete {post.carousel ? "the entire carousel" : "this post"} from {platform} for{" "}
                  {name}? This cannot be undone. Other platforms are unaffected.
                </p>
                <div className="mt-2 flex gap-4">
                  <button type="button" disabled={busy} onClick={() => setPending(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="font-semibold text-rose-600"
                    onClick={() => remove.mutate(post.id)}
                  >
                    Permanently delete
                  </button>
                </div>
              </div>
            )}
            {active === post.id && (
              <div className="ml-3 border-l pl-3">
                {replies.data?.length === 0 && <p>No replies yet.</p>}
                {replies.data?.map((r) => (
                  <div key={r.id} className="py-2">
                    <b>@{r.author}</b> {r.text}{" "}
                    {r.canModerate && (
                      <button
                        type="button"
                        className="underline"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              (r.hidden ? "Unhide" : "Hide") +
                                " this reply and its nested replies?",
                            )
                          )
                            moderate.mutate(r);
                        }}
                      >
                        {r.hidden ? "Unhide" : "Hide"} reply
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

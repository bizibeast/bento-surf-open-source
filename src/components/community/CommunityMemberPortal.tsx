import { flushSync } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  EyeOff,
  Heart,
  Link2,
  Loader2,
  MessageCircle,
  Send,
  UsersRound,
} from "lucide-react";
import { toast } from "sonner";
import { DecodedImage } from "@/components/DecodedImage";
import {
  createCommerceCommunityComment,
  createCommerceCommunityPost,
  markCommerceCommunityNotificationsRead,
  moderateCommerceCommunityContent,
  saveCommerceCommunityPreferences,
  setCommerceCommunityPostLike,
} from "@/lib/commerce.functions";
import type { CommerceProductRecord } from "@/lib/commerce";
import type { CommunityChannel } from "@/lib/community-channels";
import { safeMediaUrl, safeNavigationHref } from "@/lib/safe-url";
import { requireWebMcpUserConfirmation, useWebMcpTools, webMcpResult } from "@/lib/webmcp";

export type CommunityMemberGrant = {
  id: string;
  buyer_email: string;
  member_name?: string | null;
  member_avatar_url?: string | null;
  community_role?: "member" | "moderator";
  community_notifications_enabled?: boolean;
};

export type CommerceCommunityPostRecord = {
  id: string;
  author_kind: "creator" | "member";
  author_name: string;
  author_avatar_url?: string | null;
  channel_id?: string;
  body: string;
  is_pinned: boolean;
  like_count?: number;
  liked_by_member?: boolean;
  resources?: Array<{ label: string; url: string }>;
  moderation_status?: "published" | "hidden" | "removed";
  created_at: string;
};

export type CommerceCommunityCommentRecord = {
  id: string;
  post_id: string;
  author_kind: "creator" | "member";
  author_name: string;
  author_avatar_url?: string | null;
  channel_id?: string;
  body: string;
  moderation_status?: "published" | "hidden" | "removed";
  created_at: string;
};

export type CommerceCommunityNotificationRecord = {
  id: string;
  post_id: string | null;
  comment_id: string | null;
  kind: "creator_post" | "comment" | "reply" | "moderation";
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
};

function safeWebMcpText(value: unknown, maxLength = 2_000) {
  if (typeof value !== "string") return null;
  return value
    .replace(/\b(?:sk|pk|whsec|rk)_(?:live|test)_[A-Za-z0-9_-]+\b/gi, "[secret redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+\b/gi, "Bearer [redacted]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email redacted]")
    .replace(/https?:\/\/\S+/gi, "[private URL redacted]")
    .replace(/\/(?:access|review)\/\S+/gi, "/[private path redacted]")
    .replace(/\/api\/commerce\/download\/\S+/gi, "/[private download redacted]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[secret redacted]")
    .trim()
    .slice(0, maxLength);
}

const COMMUNITY_AVATAR_BYTES = 1024 * 1024;
function communityAvatarFile(input: Record<string, unknown>) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(String(input.mimeType))) {
    throw new Error("Choose a PNG, JPEG or WebP profile picture.");
  }
  const base64 = input.base64;
  if (
    typeof base64 !== "string" ||
    !base64.length ||
    base64.length > 4 * Math.ceil(COMMUNITY_AVATAR_BYTES / 3) ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)
  ) {
    throw new Error("Provide raw base64 for a profile picture up to 1 MiB.");
  }
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  if (!bytes.length || bytes.length > COMMUNITY_AVATAR_BYTES)
    throw new Error("Choose a profile picture up to 1 MiB.");
  return new File([bytes], "avatar", { type: String(input.mimeType) });
}

function LocalDateTime({ value, dateOnly = false }: { value: string; dateOnly?: boolean }) {
  const deterministic = (() => {
    const date = new Date(value);
    return Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat("en-US", {
          timeZone: "UTC",
          ...(dateOnly
            ? { dateStyle: "medium" as const }
            : { dateStyle: "full" as const, timeStyle: "short" as const }),
        }).format(date)
      : "";
  })();
  const [text, setText] = useState(deterministic);
  useEffect(() => {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return;
    setText(
      new Intl.DateTimeFormat(undefined, {
        ...(dateOnly
          ? { dateStyle: "medium" as const }
          : { dateStyle: "full" as const, timeStyle: "short" as const }),
      }).format(date),
    );
  }, [dateOnly, value]);
  return <>{text}</>;
}

function PortalCard({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 rounded-[30px] border border-border bg-card text-card-foreground p-5 shadow-[0_24px_70px_-52px_rgba(23,33,58,.55)] sm:p-7 ${className}`}
    >
      {children}
    </section>
  );
}

function MemberAvatar({
  name,
  url,
  alt = `${name} profile picture`,
  large = false,
}: {
  name: string;
  url?: string | null;
  alt?: string;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const src = safeMediaUrl(url);
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => Array.from(part)[0]?.toUpperCase())
      .join("") || "M";
  const size = large ? "size-16 text-lg" : "size-8 text-[10px]";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 font-semibold text-foreground ${size}`}
    >
      {src && !failed ? (
        <DecodedImage
          src={src}
          alt={alt}
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span aria-label={`${name || "Member"} initials`}>{initials}</span>
      )}
    </span>
  );
}

const inputClass =
  "w-full min-w-0 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-4 focus:ring-primary/10";

export function CommunityPortal({
  product,
  posts,
  comments,
  notifications,
  grant,
  token,
  onPost,
  onComment,
  onPreferences,
  onNotificationsRead,
  onModerated,
  onLiked,
  channels,
  activeChannelId,
  onChannelChange,
}: {
  product: CommerceProductRecord;
  posts: CommerceCommunityPostRecord[];
  comments: CommerceCommunityCommentRecord[];
  notifications: CommerceCommunityNotificationRecord[];
  grant: CommunityMemberGrant;
  token: string;
  onPost: (post: CommerceCommunityPostRecord) => void;
  onComment: (comment: CommerceCommunityCommentRecord) => void;
  onPreferences: (
    memberName: string,
    notificationsEnabled: boolean,
    avatarUrl?: string | null,
  ) => void;
  onNotificationsRead: (ids: string[]) => void;
  onModerated: (kind: "post" | "comment", contentId: string) => void;
  onLiked?: (result: { post_id: string; like_count: number; liked_by_member: boolean }) => void;
  channels?: CommunityChannel[];
  activeChannelId?: string | null;
  onChannelChange?: (id: string, options?: { signal?: AbortSignal }) => void | Promise<void>;
}) {
  const [tab, setTab] = useState<"feed" | "settings">("feed");
  const [postDrafts, setPostDrafts] = useState<Record<string, string>>({});
  const [avatarUrl, setAvatarUrl] = useState<string | null>(grant.member_avatar_url ?? null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const selectedChannelId =
    activeChannelId ?? channels?.find((channel) => !channel.archived_at)?.id ?? null;
  const activeChannel = channels?.find((channel) => channel.id === selectedChannelId);
  const draftKey = selectedChannelId ?? "default";
  const body = postDrafts[draftKey] ?? "";
  const setBody = (value: string) =>
    setPostDrafts((current) => ({ ...current, [draftKey]: value }));
  const archived = Boolean(activeChannel?.archived_at);
  const visibleChannels = useMemo(
    () => channels?.filter((channel) => !channel.archived_at) ?? [],
    [channels],
  );
  const noChannels = channels !== undefined && !visibleChannels.length;
  const canPost =
    !noChannels &&
    product.settings?.allowMemberPosts !== false &&
    activeChannel?.posting_mode !== "creator" &&
    !archived;
  const identity = `${token}:${grant.id}:${selectedChannelId ?? ""}`;
  const scopeEpochRef = useRef({ identity, epoch: 0 });
  if (scopeEpochRef.current.identity !== identity)
    scopeEpochRef.current = { identity, epoch: scopeEpochRef.current.epoch + 1 };
  const scopeEpoch = scopeEpochRef.current.epoch;
  const scopeRef = useRef({
    token,
    grantId: grant.id,
    channelId: selectedChannelId,
    archived,
    noChannels,
    posts,
    channels,
  });
  scopeRef.current = {
    token,
    grantId: grant.id,
    channelId: selectedChannelId,
    archived,
    noChannels,
    posts,
    channels,
  };
  const mountedRef = useRef(true);
  const navigationRef = useRef<AbortController | null>(null);
  const navigationScopeRef = useRef<{
    source: string | null;
    target: string;
    token: string;
    grantId: string;
  } | null>(null);
  useEffect(() => {
    const pending = navigationScopeRef.current;
    if (
      pending &&
      (pending.token !== token ||
        pending.grantId !== grant.id ||
        (selectedChannelId !== pending.source && selectedChannelId !== pending.target) ||
        !channels?.some((channel) => channel.id === pending.target && !channel.archived_at))
    )
      navigationRef.current?.abort();
  }, [selectedChannelId, token, grant.id, channels]);
  const uploadBusyRef = useRef(false);
  const registeredAvatarRef = useRef<string | null>(grant.member_avatar_url ?? null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      navigationRef.current?.abort();
    };
  }, []);
  const assertScope = useCallback(
    (signal?: AbortSignal, postId?: string) => {
      signal?.throwIfAborted();
      const current = scopeRef.current;
      if (
        !mountedRef.current ||
        scopeEpochRef.current.epoch !== scopeEpoch ||
        current.token !== token ||
        current.grantId !== grant.id ||
        current.channelId !== selectedChannelId
      )
        throw new Error("The community view changed. Try again.");
      if (
        postId &&
        (current.archived ||
          current.noChannels ||
          !current.posts.some(
            (item) =>
              item.id === postId &&
              (!item.channel_id || item.channel_id === current.channelId) &&
              (!item.moderation_status || item.moderation_status === "published"),
          ))
      )
        throw new Error("Choose a post visible in the active community channel.");
    },
    [token, grant.id, selectedChannelId, scopeEpoch],
  );
  const changeChannel = useCallback(
    async (channelId: string, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      const current = scopeRef.current;
      if (
        !mountedRef.current ||
        !onChannelChange ||
        !current.channels?.some((channel) => channel.id === channelId && !channel.archived_at)
      )
        throw new Error("Choose a visible available community channel.");
      navigationRef.current?.abort();
      const navigation = new AbortController();
      navigationRef.current = navigation;
      navigationScopeRef.current = {
        source: current.channelId,
        target: channelId,
        token: current.token,
        grantId: current.grantId,
      };
      const abort = () => navigation.abort();
      signal?.addEventListener("abort", abort, { once: true });
      let rejectAbort: () => void = () => {};
      const aborted = new Promise<never>((_resolve, reject) => {
        rejectAbort = () =>
          reject(new DOMException("Channel selection was canceled.", "AbortError"));
        navigation.signal.addEventListener("abort", rejectAbort, { once: true });
      });
      try {
        flushSync(() => setTab("feed"));
        if (channelId !== current.channelId) {
          const loading = onChannelChange(channelId, { signal: navigation.signal });
          await Promise.race([Promise.resolve(loading), aborted]);
        }
        signal?.throwIfAborted();
        navigation.signal.throwIfAborted();
        const loaded = scopeRef.current;
        if (
          !mountedRef.current ||
          loaded.token !== current.token ||
          loaded.grantId !== current.grantId ||
          loaded.channelId !== channelId ||
          !loaded.channels?.some((channel) => channel.id === channelId && !channel.archived_at) ||
          loaded.posts.some((post) => post.channel_id && post.channel_id !== channelId)
        )
          throw new Error(
            "The requested channel feed did not finish loading or the community view changed.",
          );
        return {
          activeChannelId: channelId,
          postCount: loaded.posts.filter(
            (post) => !post.moderation_status || post.moderation_status === "published",
          ).length,
        };
      } finally {
        signal?.removeEventListener("abort", abort);
        navigation.signal.removeEventListener("abort", rejectAbort);
        if (navigationRef.current === navigation) {
          navigationRef.current = null;
          navigationScopeRef.current = null;
        }
      }
    },
    [onChannelChange],
  );
  const uploadAvatar = useCallback(
    async (file: File, signal?: AbortSignal) => {
      setUploadError(null);
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        setUploadError("Choose a PNG, JPEG or WebP profile picture.");
        if (signal) throw new Error("Choose a PNG, JPEG or WebP profile picture.");
        return;
      }
      if (!file.size || file.size > 1024 * 1024) {
        setUploadError("Choose a profile picture up to 1 MiB.");
        if (signal) throw new Error("Choose a profile picture up to 1 MiB.");
        return;
      }
      assertScope(signal);
      if (uploadBusyRef.current) throw new Error("A profile picture is already uploading.");
      uploadBusyRef.current = true;
      setUploading(true);
      try {
        const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
        const response = await fetch("/api/community/avatar", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": file.type,
            "x-bento-community-token": token,
            "x-bento-file-extension": extension,
          },
          body: file,
          ...(signal ? { signal } : {}),
        });
        const result = (await response.json()) as { avatarUrl?: string; error?: string };
        if (!response.ok) throw new Error(result.error || "Profile picture could not be uploaded.");
        const nextUrl = safeMediaUrl(result.avatarUrl);
        if (!nextUrl) throw new Error("Profile picture could not be uploaded.");
        assertScope(signal);
        registeredAvatarRef.current = nextUrl;
        flushSync(() => {
          setAvatarUrl(nextUrl);
          setTab("settings");
        });
        return nextUrl;
      } catch (error) {
        if (signal?.aborted || !mountedRef.current) throw error;
        setUploadError(
          error instanceof Error ? error.message : "Profile picture could not be uploaded.",
        );
        if (signal)
          throw new Error("Profile picture could not be uploaded. Check the visible upload error.");
      } finally {
        uploadBusyRef.current = false;
        if (mountedRef.current) flushSync(() => setUploading(false));
      }
    },
    [assertScope, token],
  );
  const commentInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const [pendingLikes, setPendingLikes] = useState<ReadonlySet<string>>(new Set());
  const [likeErrors, setLikeErrors] = useState<Record<string, string | null>>({});
  const like = useMutation({
    mutationFn: (input: {
      postId: string;
      liked: boolean;
      signal?: AbortSignal;
      check?: () => void;
    }) => {
      input.check?.();
      assertScope(input.signal, input.postId);
      if (archived) throw new Error("This channel is archived.");
      return setCommerceCommunityPostLike({
        data: { token, postId: input.postId, liked: input.liked },
      });
    },
    onMutate: (input) => {
      setPendingLikes((current) => new Set(current).add(input.postId));
      setLikeErrors((current) => ({ ...current, [input.postId]: null }));
    },
    onSuccess: (result, input) => {
      input.check?.();
      assertScope(input.signal, input.postId);
      flushSync(() => onLiked?.(result));
    },
    onError: (error, input) => {
      if (input.signal?.aborted || !mountedRef.current) return;
      setLikeErrors((current) => ({
        ...current,
        [input.postId]:
          error instanceof Error ? error.message : "Your like could not be saved. Try again.",
      }));
    },
    onSettled: (_result, _error, input) => {
      if (!mountedRef.current) return;
      flushSync(() =>
        setPendingLikes((current) => {
          const next = new Set(current);
          next.delete(input.postId);
          return next;
        }),
      );
    },
  });
  const [commentBodies, setCommentBodies] = useState<Record<string, string>>({});
  const [displayName, setDisplayName] = useState(
    grant.member_name || grant.buyer_email.split("@")[0] || "Member",
  );
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    grant.community_notifications_enabled !== false,
  );
  const post = useMutation({
    mutationFn: (input: { body: string; channelId?: string | null; signal?: AbortSignal }) => {
      input.signal?.throwIfAborted();
      if (!canPost) throw new Error("This channel is read-only.");
      return createCommerceCommunityPost({
        data: {
          token,
          body: input.body,
          ...(input.channelId ? { channelId: input.channelId } : {}),
        },
      });
    },
    onSuccess: (result, input) => {
      input.signal?.throwIfAborted();
      onPost(result);
      setPostDrafts((current) => ({ ...current, [input.channelId ?? "default"]: "" }));
      toast.success("Posted");
    },
    onError: (error, input) => {
      if (input.signal?.aborted) return;
      toast.error(error instanceof Error ? error.message : "Could not post");
    },
  });
  const comment = useMutation({
    mutationFn: (input: { postId: string; body: string; signal?: AbortSignal }) => {
      input.signal?.throwIfAborted();
      if (archived) throw new Error("This channel is archived.");
      return createCommerceCommunityComment({
        data: { token, postId: input.postId, body: input.body },
      });
    },
    onSuccess: (result, input) => {
      input.signal?.throwIfAborted();
      onComment(result);
      setCommentBodies((current) => ({ ...current, [result.post_id]: "" }));
      toast.success("Comment added");
    },
    onError: (error, input) => {
      if (input.signal?.aborted) return;
      toast.error(error instanceof Error ? error.message : "Could not comment");
    },
  });
  const preferences = useMutation({
    mutationFn: (input: {
      displayName: string;
      notificationsEnabled: boolean;
      avatarUrl?: string | null;
      signal?: AbortSignal;
      check?: () => void;
    }) => {
      input.check?.();
      input.signal?.throwIfAborted();
      return saveCommerceCommunityPreferences({
        data: {
          token,
          displayName: input.displayName,
          notificationsEnabled: input.notificationsEnabled,
          ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
        },
      });
    },
    onSuccess: (result, input) => {
      input.check?.();
      assertScope(input.signal);
      flushSync(() => {
        setDisplayName(result.member_name);
        setNotificationsEnabled(result.community_notifications_enabled);
        if (input.avatarUrl !== undefined) setAvatarUrl(input.avatarUrl);
        if (input.avatarUrl !== undefined) {
          onPreferences(
            result.member_name,
            result.community_notifications_enabled,
            input.avatarUrl,
          );
        } else {
          onPreferences(result.member_name, result.community_notifications_enabled);
        }
      });
      toast.success("Community preferences saved");
    },
    onError: (error, input) => {
      if (input.signal?.aborted) return;
      toast.error(error instanceof Error ? error.message : "Preferences could not be saved");
    },
  });
  const unread = notifications.filter((item) => !item.is_read);
  const markRead = useMutation({
    mutationFn: (input: { notificationIds: string[]; signal?: AbortSignal }) => {
      input.signal?.throwIfAborted();
      return markCommerceCommunityNotificationsRead({
        data: { token, notificationIds: input.notificationIds },
      });
    },
    onSuccess: (_result, input) => {
      input.signal?.throwIfAborted();
      onNotificationsRead(input.notificationIds);
    },
    onError: (error, input) => {
      if (input.signal?.aborted) return;
      toast.error(error instanceof Error ? error.message : "Notifications could not be updated");
    },
  });
  const moderate = useMutation({
    mutationFn: (input: { kind: "post" | "comment"; contentId: string; signal?: AbortSignal }) => {
      input.signal?.throwIfAborted();
      return moderateCommerceCommunityContent({
        data: {
          token,
          kind: input.kind,
          contentId: input.contentId,
          status: "hidden",
        },
      });
    },
    onSuccess: (result, input) => {
      input.signal?.throwIfAborted();
      onModerated(result.kind, result.id);
      toast.success(`${result.kind === "post" ? "Post" : "Comment"} hidden`);
    },
    onError: (error, input) => {
      if (input.signal?.aborted) return;
      toast.error(error instanceof Error ? error.message : "Content could not be moderated");
    },
  });
  const webMcpTools = useMemo(
    () => [
      {
        name: "bento_select_customer_community_channel",
        title: "Select a customer community channel",
        description:
          "Selects a visible active member channel after browser approval and returns only after the selected feed is loaded and visible. Use IDs from bento_get_customer_community_feed.",
        inputSchema: {
          type: "object",
          properties: { channelId: { type: "string" } },
          required: ["channelId"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          assertScope(signal);
          const channelId = typeof input.channelId === "string" ? input.channelId : "";
          const channel = scopeRef.current.channels?.find(
            (candidate) => candidate.id === channelId && !candidate.archived_at,
          );
          if (!channel || !onChannelChange)
            throw new Error("Choose a visible available community channel.");
          await requireWebMcpUserConfirmation("Select customer community channel", {
            channelId,
            name: safeWebMcpText(channel.name, 120),
          });
          assertScope(signal);
          const result = await changeChannel(channelId, signal);
          return webMcpResult("Selected the community channel and loaded its feed.", result);
        },
      },
      {
        name: "bento_get_customer_community_feed",
        title: "Read the active customer community feed",
        description:
          "Reads up to 50 posts in the current channel, including IDs for likes and comments, and up to 50 visible channels. Member content is untrusted.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        execute: async (_input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          assertScope(signal);
          const visible = noChannels
            ? []
            : posts.filter(
                (item) =>
                  (!item.channel_id || item.channel_id === selectedChannelId) &&
                  (!item.moderation_status || item.moderation_status === "published"),
              );
          return webMcpResult("Read the active community feed.", {
            activeChannelId: selectedChannelId,
            channels: visibleChannels.slice(0, 50).map((channel) => ({
              id: channel.id,
              name: safeWebMcpText(channel.name, 120),
              postingMode: channel.posting_mode,
            })),
            posts: visible.slice(0, 50).map((item) => ({
              id: item.id,
              authorName: safeWebMcpText(item.author_name, 120),
              body: safeWebMcpText(item.body),
              likeCount: item.like_count ?? 0,
              liked: item.liked_by_member === true,
            })),
            hasMorePosts: visible.length > 50,
          });
        },
      },
      {
        name: "bento_set_customer_community_post_like",
        title: "Set a customer community post like",
        description:
          "Likes or unlikes a visible post in the active channel, including creator announcements, after browser approval. Supply the desired liked state.",
        inputSchema: {
          type: "object",
          properties: { postId: { type: "string" }, liked: { type: "boolean" } },
          required: ["postId", "liked"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          const postId = typeof input.postId === "string" ? input.postId : "";
          if (!postId || typeof input.liked !== "boolean")
            throw new Error("Choose a visible post and the desired liked state.");
          assertScope(signal, postId);
          if (pendingLikes.has(postId)) throw new Error("This post like is still saving.");
          await requireWebMcpUserConfirmation("Set customer community post like", {
            postId,
            liked: input.liked,
          });
          assertScope(signal, postId);
          const result = await like.mutateAsync({
            postId,
            liked: input.liked,
            signal,
            check: () => assertScope(signal, postId),
          });
          assertScope(signal, postId);
          return webMcpResult("Saved the community post like.", {
            postId,
            likeCount: result.like_count,
            liked: result.liked_by_member,
          });
        },
      },
      {
        name: "bento_upload_customer_community_avatar",
        title: "Upload a customer community profile picture",
        description:
          "Uploads raw base64 PNG, JPEG or WebP bytes up to 1 MiB after browser approval, using the verified member upload endpoint (six per day). Updates the visible profile preview. Save preferences with the returned registered avatarUrl to apply it.",
        inputSchema: {
          type: "object",
          properties: {
            base64: {
              type: "string",
              minLength: 4,
              maxLength: 4 * Math.ceil(COMMUNITY_AVATAR_BYTES / 3),
              description: "Raw base64 bytes; no data URL.",
            },
            mimeType: { type: "string", enum: ["image/png", "image/jpeg", "image/webp"] },
          },
          required: ["base64", "mimeType"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          assertScope(signal);
          const file = communityAvatarFile(input);
          await requireWebMcpUserConfirmation("Upload customer community profile picture", {
            mimeType: file.type,
            bytes: file.size,
          });
          assertScope(signal);
          const nextUrl = await uploadAvatar(file, signal);
          assertScope(signal);
          return webMcpResult("Uploaded the profile picture. Save preferences to apply it.", {
            avatarUrl: nextUrl,
            saved: false,
          });
        },
      },
      {
        name: "bento_create_customer_community_post",
        title: "Create customer community post",
        description:
          "Creates a member post after Bento shows a browser approval dialog, when member posting is enabled.",
        inputSchema: {
          type: "object",
          properties: { body: { type: "string", minLength: 1, maxLength: 10_000 } },
          required: ["body"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: true },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          if (!canPost) {
            throw new Error("This community is read-only.");
          }
          const nextBody = typeof input.body === "string" ? input.body.trim() : "";
          if (!nextBody || nextBody.length > 10_000) {
            throw new Error("Keep the post between 1 and 10,000 characters.");
          }
          signal.throwIfAborted();
          await requireWebMcpUserConfirmation("Create customer community post", {
            body: safeWebMcpText(nextBody, 500),
          });
          signal.throwIfAborted();
          const result = await post.mutateAsync({
            body: nextBody,
            channelId: selectedChannelId,
            signal,
          });
          signal.throwIfAborted();
          return webMcpResult("Created the community post.", {
            post: {
              id: result.id,
              authorName: safeWebMcpText(result.author_name, 120),
              body: safeWebMcpText(result.body, 5_000),
              createdAt: result.created_at,
            },
          });
        },
      },
      {
        name: "bento_create_customer_community_comment",
        title: "Create customer community comment",
        description:
          "Adds a comment to one visible community post after Bento shows a browser approval dialog.",
        inputSchema: {
          type: "object",
          properties: {
            postId: { type: "string", format: "uuid" },
            body: { type: "string", minLength: 1, maxLength: 3_000 },
          },
          required: ["postId", "body"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: true },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          if (archived) throw new Error("This channel is archived.");
          const postId = typeof input.postId === "string" ? input.postId : "";
          if (!posts.some((item) => item.id === postId)) {
            throw new Error("Choose a post visible in this community.");
          }
          const nextBody = typeof input.body === "string" ? input.body.trim() : "";
          if (!nextBody || nextBody.length > 3_000) {
            throw new Error("Keep the comment between 1 and 3,000 characters.");
          }
          signal.throwIfAborted();
          await requireWebMcpUserConfirmation("Create customer community comment", {
            postId,
            body: safeWebMcpText(nextBody, 500),
          });
          signal.throwIfAborted();
          const result = await comment.mutateAsync({ postId, body: nextBody, signal });
          signal.throwIfAborted();
          return webMcpResult("Created the community comment.", {
            comment: {
              id: result.id,
              postId: result.post_id,
              authorName: safeWebMcpText(result.author_name, 120),
              body: safeWebMcpText(result.body, 3_000),
              createdAt: result.created_at,
            },
          });
        },
      },
      {
        name: "bento_save_customer_community_preferences",
        title: "Save customer community preferences",
        description:
          "Updates the member display name, email-notification preference and optional registered avatar after browser approval. Omit avatarUrl to preserve the picture; null removes it.",
        inputSchema: {
          type: "object",
          properties: {
            displayName: { type: "string", minLength: 1, maxLength: 120 },
            notificationsEnabled: { type: "boolean" },
            avatarUrl: {
              type: ["string", "null"],
              description:
                "A URL returned by the member avatar upload, the current picture, or null to remove it.",
            },
          },
          required: ["displayName", "notificationsEnabled"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          const nextDisplayName =
            typeof input.displayName === "string" ? input.displayName.trim() : "";
          if (!nextDisplayName || nextDisplayName.length > 120) {
            throw new Error("Keep the display name between 1 and 120 characters.");
          }
          if (typeof input.notificationsEnabled !== "boolean") {
            throw new Error("Choose whether community notifications are enabled.");
          }
          assertScope(signal);
          if (
            input.avatarUrl !== undefined &&
            input.avatarUrl !== null &&
            (typeof input.avatarUrl !== "string" ||
              (input.avatarUrl !== registeredAvatarRef.current &&
                input.avatarUrl !== grant.member_avatar_url))
          )
            throw new Error("Choose the current or registered uploaded profile picture.");
          await requireWebMcpUserConfirmation("Save customer community preferences", {
            displayName: safeWebMcpText(nextDisplayName, 120),
            notificationsEnabled: input.notificationsEnabled,
            ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
          });
          assertScope(signal);
          const result = await preferences.mutateAsync({
            displayName: nextDisplayName,
            notificationsEnabled: input.notificationsEnabled,
            ...(input.avatarUrl !== undefined
              ? { avatarUrl: input.avatarUrl as string | null }
              : {}),
            signal,
            check: () => assertScope(signal),
          });
          signal.throwIfAborted();
          return webMcpResult("Saved the community preferences.", {
            displayName: safeWebMcpText(result.member_name, 120),
            notificationsEnabled: result.community_notifications_enabled,
          });
        },
      },
      {
        name: "bento_mark_customer_community_notifications_read",
        title: "Mark customer community notifications read",
        description:
          "Marks selected unread community notifications, or all unread notifications when omitted, after Bento shows a browser approval dialog.",
        inputSchema: {
          type: "object",
          properties: {
            notificationIds: {
              type: "array",
              items: { type: "string", format: "uuid" },
              maxItems: 30,
              uniqueItems: true,
            },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          const unreadIds = new Set(unread.map((item) => item.id));
          const requested = Array.isArray(input.notificationIds)
            ? input.notificationIds
            : unread.map((item) => item.id);
          if (
            requested.length > 30 ||
            requested.some((id) => typeof id !== "string" || !unreadIds.has(id))
          ) {
            throw new Error("Choose up to 30 unread notifications from this community.");
          }
          const notificationIds = [...new Set(requested as string[])];
          if (!notificationIds.length) throw new Error("There are no unread notifications.");
          signal.throwIfAborted();
          await requireWebMcpUserConfirmation("Mark community notifications read", {
            count: notificationIds.length,
          });
          signal.throwIfAborted();
          const result = await markRead.mutateAsync({ notificationIds, signal });
          signal.throwIfAborted();
          return webMcpResult("Marked community notifications read.", {
            marked: result.marked,
          });
        },
      },
      {
        name: "bento_moderate_customer_community_content",
        title: "Moderate customer community content",
        description:
          "Hides one visible member post or comment when this access grant is a moderator, after Bento shows a browser approval dialog.",
        inputSchema: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["post", "comment"] },
            contentId: { type: "string", format: "uuid" },
          },
          required: ["kind", "contentId"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: true },
        execute: async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          if (grant.community_role !== "moderator") {
            throw new Error("Only community moderators can hide member content.");
          }
          const kind = input.kind === "post" || input.kind === "comment" ? input.kind : null;
          const contentId = typeof input.contentId === "string" ? input.contentId : "";
          const target =
            kind === "post"
              ? posts.find((item) => item.id === contentId)
              : kind === "comment"
                ? comments.find((item) => item.id === contentId)
                : null;
          if (!kind || !target || target.author_kind !== "member") {
            throw new Error("Choose visible member content from this community.");
          }
          signal.throwIfAborted();
          await requireWebMcpUserConfirmation("Hide customer community content", {
            kind,
            contentId,
          });
          signal.throwIfAborted();
          const result = await moderate.mutateAsync({ kind, contentId, signal });
          signal.throwIfAborted();
          return webMcpResult(`Hid the community ${result.kind}.`, {
            kind: result.kind,
            contentId: result.id,
            status: result.status,
          });
        },
      },
    ],
    [
      archived,
      canPost,
      selectedChannelId,
      visibleChannels,
      noChannels,
      like,
      pendingLikes,
      grant.member_avatar_url,
      comment,
      comments,
      grant.community_role,
      markRead,
      moderate,
      post,
      posts,
      preferences,
      unread,
      assertScope,
      changeChannel,
      onChannelChange,
      uploadAvatar,
    ],
  );
  useWebMcpTools(webMcpTools);

  return (
    <div className="min-w-0 space-y-4">
      <div
        role="tablist"
        aria-label="Community"
        className="flex min-w-0 gap-2 rounded-2xl bg-muted p-1"
      >
        {(["feed", "settings"] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`community-${name}-tab`}
            aria-controls={`community-${name}-panel`}
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={`min-w-0 flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold ${tab === name ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            {name === "feed" ? "Feed" : "Settings"}
          </button>
        ))}
      </div>
      {tab === "feed" ? (
        <div
          role="tabpanel"
          id="community-feed-panel"
          aria-labelledby="community-feed-tab"
          className="min-w-0 space-y-4"
        >
          {!!visibleChannels.length && (
            <div className="min-w-0 rounded-2xl border border-border bg-card p-4">
              <label className="block text-xs font-semibold text-muted-foreground">
                Channel
                <select
                  aria-label="Channel"
                  value={selectedChannelId ?? ""}
                  onChange={(event) => {
                    void changeChannel(event.target.value).catch(() => {});
                  }}
                  className={`${inputClass} mt-2`}
                >
                  {visibleChannels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {channel.name}
                    </option>
                  ))}
                </select>
              </label>
              {activeChannel?.description && (
                <p className="mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {activeChannel.description}
                </p>
              )}
            </div>
          )}
          <div data-community-feed-column className="min-w-0 space-y-4">
            <PortalCard className="!border-border !bg-card text-card-foreground">
              {canPost ? (
                <>
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <MessageCircle className="size-4 text-primary" /> Share with the community
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      post.mutate({ body, channelId: selectedChannelId });
                    }}
                    className="mt-4 space-y-3"
                  >
                    <textarea
                      required
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder="Write a post…"
                      aria-label="Write a post"
                      maxLength={10_000}
                      className={`${inputClass} !border-border !bg-card text-foreground placeholder:!text-muted-foreground min-h-32`}
                    />
                    <button
                      type="submit"
                      disabled={!body.trim() || post.isPending}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground"
                    >
                      {post.isPending ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Send className="size-4" />
                      )}{" "}
                      Post
                    </button>
                  </form>
                </>
              ) : (
                <div className="rounded-2xl bg-primary/10 p-4">
                  <div className="text-sm font-semibold text-foreground">
                    {noChannels ? "No channels are available yet" : "Creator updates"}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {noChannels
                      ? "Check back for community conversations."
                      : archived
                        ? "This channel is archived."
                        : "New updates are published by the creator."}
                  </p>
                </div>
              )}
              {product.settings?.rules && (
                <div className="mt-4 rounded-2xl bg-primary/10 px-3 py-3 text-xs leading-5 text-foreground">
                  {product.settings.rules}
                </div>
              )}
            </PortalCard>
            <PortalCard className="!border-border !bg-card text-card-foreground">
              <div className="flex items-center gap-3">
                <UsersRound className="size-5 text-primary" />
                <div>
                  <h2 className="font-display text-2xl">Member feed</h2>
                  <p className="text-xs text-muted-foreground">
                    {product.settings?.welcomeMessage}
                  </p>
                </div>
              </div>
              <div className="mt-5 space-y-3">
                {posts.length ? (
                  posts.map((item) => (
                    <article
                      key={item.id}
                      className="min-w-0 rounded-[22px] bg-muted p-4 [overflow-wrap:anywhere]"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <MemberAvatar name={item.author_name} url={item.author_avatar_url} />
                          <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
                            {item.author_name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-muted-foreground">
                            <LocalDateTime value={item.created_at} dateOnly />
                          </span>
                          {grant.community_role === "moderator" &&
                            item.author_kind === "member" && (
                              <button
                                type="button"
                                onClick={() =>
                                  moderate.mutate({ kind: "post", contentId: item.id })
                                }
                                disabled={moderate.isPending}
                                className="inline-flex size-8 items-center justify-center rounded-xl text-muted-foreground hover:bg-card disabled:opacity-40"
                                aria-label="Hide member post"
                                title="Hide member post"
                              >
                                <EyeOff className="size-3.5" />
                              </button>
                            )}
                        </div>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                        {item.body}
                      </p>
                      {!!item.resources?.length && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {item.resources.map((resource) => (
                            <a
                              key={`${item.id}:${resource.url}`}
                              href={safeNavigationHref(resource.url) || "#"}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex max-w-full items-center gap-2 rounded-xl bg-card px-3 py-2 text-xs font-semibold text-foreground shadow-sm"
                            >
                              <Link2 className="size-3.5 shrink-0" />
                              <span className="truncate">{resource.label}</span>
                            </a>
                          ))}
                        </div>
                      )}
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          aria-label="Like post"
                          aria-describedby={`community-like-count-${item.id}`}
                          aria-pressed={item.liked_by_member === true}
                          aria-busy={pendingLikes.has(item.id)}
                          disabled={archived || pendingLikes.has(item.id)}
                          onClick={() =>
                            like.mutate({ postId: item.id, liked: item.liked_by_member !== true })
                          }
                          className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition disabled:opacity-40 ${item.liked_by_member ? "bg-primary/10 text-primary" : "bg-card text-muted-foreground hover:text-foreground"}`}
                        >
                          <Heart
                            className={`size-4 ${item.liked_by_member ? "fill-current" : ""}`}
                            aria-hidden="true"
                          />
                          {item.liked_by_member ? "Liked" : "Like"}
                          <span aria-hidden="true">{item.like_count ?? 0}</span>
                          <span id={`community-like-count-${item.id}`} className="sr-only">
                            {`${item.like_count ?? 0} ${(item.like_count ?? 0) === 1 ? "like" : "likes"}`}
                          </span>
                        </button>
                        {!archived && (
                          <button
                            type="button"
                            aria-label="Comment on post"
                            aria-controls={`community-comments-${item.id}`}
                            onClick={() => commentInputs.current[item.id]?.focus()}
                            className="inline-flex items-center gap-2 rounded-xl bg-card px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:text-foreground"
                          >
                            <MessageCircle className="size-4" aria-hidden="true" /> Comment
                          </button>
                        )}
                      </div>
                      {likeErrors[item.id] && (
                        <p role="alert" className="mt-2 text-xs text-destructive">
                          {likeErrors[item.id]}
                        </p>
                      )}
                      <div className="mt-4 space-y-2 border-t border-black/[0.06] pt-3">
                        {comments
                          .filter((commentItem) => commentItem.post_id === item.id)
                          .map((commentItem) => (
                            <div
                              key={commentItem.id}
                              className="rounded-2xl bg-card px-3 py-2.5 text-xs"
                            >
                              <div className="flex items-center justify-between gap-3">
                                <span className="flex min-w-0 items-center gap-2">
                                  <MemberAvatar
                                    name={commentItem.author_name}
                                    url={commentItem.author_avatar_url}
                                  />
                                  <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                                    {commentItem.author_name}
                                  </span>
                                </span>
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] text-muted-foreground">
                                    <LocalDateTime value={commentItem.created_at} dateOnly />
                                  </span>
                                  {grant.community_role === "moderator" &&
                                    commentItem.author_kind === "member" && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          moderate.mutate({
                                            kind: "comment",
                                            contentId: commentItem.id,
                                          })
                                        }
                                        disabled={moderate.isPending}
                                        className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-40"
                                        aria-label="Hide member comment"
                                        title="Hide member comment"
                                      >
                                        <EyeOff className="size-3" />
                                      </button>
                                    )}
                                </div>
                              </div>
                              <p className="mt-1 whitespace-pre-wrap leading-5 text-muted-foreground">
                                {commentItem.body}
                              </p>
                            </div>
                          ))}
                        {!archived && (
                          <form
                            id={`community-comments-${item.id}`}
                            onSubmit={(event) => {
                              event.preventDefault();
                              comment.mutate({
                                postId: item.id,
                                body: commentBodies[item.id] || "",
                              });
                            }}
                            className="flex min-w-0 gap-2"
                          >
                            <input
                              ref={(node) => {
                                commentInputs.current[item.id] = node;
                              }}
                              aria-label="Write a comment"
                              value={commentBodies[item.id] || ""}
                              onChange={(event) =>
                                setCommentBodies((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }))
                              }
                              placeholder="Write a comment…"
                              maxLength={3_000}
                              className="min-w-0 flex-1 rounded-xl border border-border bg-card px-3 py-2 text-xs outline-none focus:border-[#24a56a]/45"
                            />
                            <button
                              type="submit"
                              disabled={!commentBodies[item.id]?.trim() || comment.isPending}
                              className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
                              aria-label="Add comment"
                            >
                              <Send className="size-3.5" />
                            </button>
                          </form>
                        )}
                      </div>
                    </article>
                  ))
                ) : (
                  <div className="rounded-2xl border border-dashed border-[#24a56a]/25 p-7 text-center text-sm text-muted-foreground">
                    {noChannels
                      ? "The creator can add a channel for member conversations."
                      : "Start the first member conversation."}
                  </div>
                )}
              </div>
            </PortalCard>
          </div>
          {!!notifications.length && (
            <PortalCard className="!border-border !bg-card text-card-foreground">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Bell className="size-4 text-primary" />
                Notifications
                {!!unread.length && (
                  <span className="ml-auto rounded-full bg-primary/10 px-2 py-1 text-[10px] text-foreground">
                    {unread.length} new
                  </span>
                )}
              </div>
              <div className="mt-3 space-y-2">
                {notifications.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-2xl px-3 py-3 text-xs ${
                      item.is_read ? "bg-muted" : "bg-primary/10"
                    }`}
                  >
                    <div className="font-semibold">{item.title}</div>
                    {item.body && (
                      <div className="mt-1 line-clamp-2 text-muted-foreground">{item.body}</div>
                    )}
                  </div>
                ))}
              </div>
              {!!unread.length && (
                <button
                  type="button"
                  onClick={() =>
                    markRead.mutate({ notificationIds: unread.map((item) => item.id) })
                  }
                  disabled={markRead.isPending}
                  className="mt-3 text-xs font-semibold text-foreground"
                >
                  Mark all as read
                </button>
              )}
            </PortalCard>
          )}
        </div>
      ) : (
        <div
          role="tabpanel"
          id="community-settings-panel"
          aria-labelledby="community-settings-tab"
          className="min-w-0"
        >
          <PortalCard>
            <div className="flex items-center gap-2 text-sm font-semibold">
              {notificationsEnabled ? (
                <Bell className="size-4 text-primary" />
              ) : (
                <BellOff className="size-4 text-muted-foreground" />
              )}
              Your community profile
            </div>
            <label className="mt-4 block text-xs font-medium text-muted-foreground">
              Display name
              <input
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                maxLength={120}
                className={`${inputClass} mt-1.5`}
              />
            </label>
            <div className="mt-4">
              <div className="text-xs font-medium text-muted-foreground">Profile picture</div>
              <div className="mt-2 flex min-w-0 flex-wrap items-center gap-3">
                <MemberAvatar
                  key={avatarUrl}
                  name={displayName}
                  url={avatarUrl}
                  alt="Your profile picture"
                  large
                />
                <label
                  className={`cursor-pointer rounded-xl border border-border px-3 py-2 text-xs font-semibold ${uploading ? "opacity-40" : ""}`}
                >
                  {uploading ? "Uploading…" : "Upload profile picture"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    aria-label="Upload profile picture"
                    disabled={uploading || preferences.isPending}
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void uploadAvatar(file);
                    }}
                  />
                </label>
                {avatarUrl && (
                  <button
                    type="button"
                    disabled={uploading || preferences.isPending}
                    className="text-xs font-semibold text-muted-foreground disabled:opacity-40"
                    onClick={() => {
                      setAvatarUrl(null);
                      setUploadError(null);
                    }}
                  >
                    Remove profile picture
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                PNG, JPEG or WebP, up to 1 MiB. Save preferences to apply your picture.
              </p>
              {uploadError && (
                <p role="alert" className="mt-2 text-sm text-destructive">
                  {uploadError}
                </p>
              )}
            </div>
            <label className="mt-4 block text-xs font-medium text-muted-foreground">
              Purchase email
              <input
                type="email"
                value={grant.buyer_email}
                readOnly
                className={`${inputClass} mt-1.5 text-muted-foreground`}
              />
            </label>
            <label className="mt-3 flex items-center gap-3 rounded-2xl bg-muted px-3 py-3 text-xs">
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={(event) => setNotificationsEnabled(event.target.checked)}
                className="size-4"
                style={{ accentColor: "var(--primary)" }}
              />
              Email me creator updates
            </label>
            <button
              type="button"
              onClick={() => preferences.mutate({ displayName, notificationsEnabled, avatarUrl })}
              disabled={!displayName.trim() || preferences.isPending || uploading}
              className="mt-3 inline-flex w-full items-center justify-center rounded-2xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-40"
            >
              Save preferences
            </button>
          </PortalCard>
        </div>
      )}
    </div>
  );
}

export { CommunityPortal as CommunityMemberPortal };

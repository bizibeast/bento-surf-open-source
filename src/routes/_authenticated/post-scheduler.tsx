import { YouTubeSettings } from "@/components/scheduler/YouTubeSettings";
import { youtubeUploadSettingsShape, type YouTubeUploadSettings } from "@/lib/youtube-settings";
import {
  SchedulerFirstComment,
  SchedulerThreadReplies,
} from "@/components/scheduler/SchedulerFollowUps";
import { splitXThread, xThreadReplies } from "@/lib/scheduler-follow-ups";
import { AutoDmDelaySettings } from "@/components/AutoDmDelaySettings";
import { DraftReviewNotice } from "@/components/content/DraftReviewNotice";
import { SchedulerActionButton } from "@/components/scheduler/SchedulerActionButton";
import { SchedulerPostAutoDm } from "@/components/scheduler/SchedulerPostAutoDm";
import {
  scheduledPostAutoDmDraft,
  scheduledPostAutoDmSettings,
  scheduledPostAutoDmSchemas,
} from "@/lib/scheduled-post-auto-dm";
import { InstagramPublicRepliesEditor } from "@/components/InstagramPublicRepliesEditor";
import { INSTAGRAM_AUTO_DM_DEFAULTS as autoDmDefaults } from "@/lib/instagram-auto-dm-defaults";
import { SchedulerMediaPicker } from "@/components/scheduler/SchedulerMediaPicker";
import { XCommunityPicker } from "@/components/scheduler/XCommunityPicker";
import { xCommunityFromSettings, recentXCommunities, type XCommunity } from "@/lib/x-community";
import { SchedulerAutoRepost } from "@/components/scheduler/SchedulerAutoRepost";
import { repostPreferences, repostSettings } from "@/lib/scheduler-repost";
import { SchedulerRewrite } from "@/components/scheduler/SchedulerRewrite";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type ComponentType,
  type DragEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Film,
  ImagePlus,
  LoaderCircle,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Repeat2,
  Send,
  Settings,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import {
  SiFacebook,
  SiInstagram,
  SiReddit,
  SiTiktok,
  SiThreads,
  SiX as SiXLogo,
  SiYoutube,
} from "react-icons/si";
import { FaLinkedinIn } from "react-icons/fa";
import { toast } from "sonner";
import { UpgradeDialog } from "@/components/UpgradeDialog";
import { DecodedImage } from "@/components/DecodedImage";
import { InstagramReelAudioEditor } from "@/components/scheduler/InstagramReelAudioEditor";
import { PreviewAvatar, ProviderPostPreview } from "@/components/scheduler/ProviderPostPreview";
import { XArticleEditor, XArticlePreview } from "@/components/scheduler/XArticleEditor";
import { PostingTimesDialog } from "@/components/scheduler/PostingTimesDialog";
import { AppHeader } from "@/components/AppHeader";
import { MicroAppPanel, MicroAppTabMotion } from "@/components/MicroAppPanel";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { micro } from "@/lib/micro-app-ui";
import {
  xArticleDocument,
  xArticlePlainText,
  xPostTextLength,
  type XArticleDocument,
} from "@/lib/x-account";
import { uploadFileResult } from "@/lib/upload";
import { prepareSchedulerImageUpload } from "@/lib/image-upload";
import {
  prepareSchedulerVideoUpload,
  VIDEO_OPTIMIZATION_SOURCE_MAX_BYTES,
} from "@/lib/video-upload";
import { schedulerImageByteLimit, schedulerVideoByteLimit } from "@/lib/social-media-limits";
import { SOCIAL_IMAGE_OPTIMIZATION_MAX_BYTES } from "@/lib/social-provider-media";
import { uploadLimitMb } from "@/lib/plans";
import { browserTimeZone } from "@/lib/timezones";
import {
  cancelSocialPost,
  deleteSocialPost,
  duplicateSocialPost,
  getRedditCommunities,
  getSocialScheduler,
  getSocialDraftById,
  prepareSocialAgentDraft,
  getTikTokCreatorInfo,
  moveSocialPostToDraft,
  refreshSocialConnectionAvatar,
  retryFailedSocialPost,
  savePostingSchedule,
  rescheduleSocialPost,
  saveSocialPost,
} from "@/lib/social-scheduler.functions";
import { searchSocialMentions } from "@/lib/social-mentions.functions";
import { socialMentionPopupPlacement } from "@/lib/social-mention-popup";
import {
  insertSocialMention,
  mentionQueryAtCursor,
  remapSocialMentions,
  validSocialMentions,
  type SocialMentionSuggestion,
} from "@/lib/social-mentions";
import {
  SOCIAL_PROVIDER_DEFINITIONS,
  instagramReelAudioFor,
  instagramCatalogAudioFor,
  instagramCatalogAudioSchema,
  type InstagramCatalogAudio,
  type InstagramReelAudio,
  prepareSchedulerMediaFiles,
  schedulerCaptionLabel,
  schedulerCaptionLimit,
  youtubeDescriptionBytes,
  schedulerCaptionPlaceholder,
  schedulerMediaCompatibility,
  schedulerMediaKindForFile,
  schedulerPostEngagement,
  autoRepostSchema,
  scheduledInstagramAutoDmSchema,
  schedulerUsesCaption,
  socialCalendarDateKey,
  socialCalendarDates,
  socialCalendarToday,
  isSocialCalendarPost,
  scheduleTimeForDate,
  defaultScheduleTime,
  nextPostingSlot,
  matchingPostingSlot,
  isSchedulableCalendarDay,
  validatePostForProviders,
  youtubeDetectedFormat,
  clampTikTokCoverTimestampMs,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  type InstagramTrialGraduationStrategy,
  type SchedulerConnection,
  type SchedulerMedia,
  type SchedulerPost,
  type SchedulerTarget,
  type PostingSchedule,
  type SocialProviderSettings,
  type SocialProvider,
  type YouTubePostFormat,
  type YouTubeVideoMeta,
} from "@/lib/social-scheduler";
import { isoToZonedDateTimeInput, zonedDateTimeInputToIso } from "@/lib/local-datetime";
import { schedulerPollInterval } from "@/lib/page-poll";
import { usePageActivity } from "@/hooks/use-page-activity";
import {
  requireWebMcpUserConfirmation,
  useWebMcpTools,
  webMcpResult,
  type WebMcpTool,
} from "@/lib/webmcp";

function youtubeOptionsFrom(settings: Record<string, unknown>): Partial<YouTubeUploadSettings> {
  return Object.fromEntries(
    Object.keys(youtubeUploadSettingsShape)
      .filter((key) => settings[key] !== undefined)
      .map((key) => [key, settings[key]]),
  );
}

export const Route = createFileRoute("/_authenticated/post-scheduler")({
  validateSearch: (search: Record<string, unknown>): { postId?: string; view?: "published" } => ({
    ...(search.view === "published" ? { view: "published" as const } : {}),
    postId:
      typeof search.postId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        search.postId,
      )
        ? search.postId
        : undefined,
  }),
  head: () => ({ meta: [{ title: "Social scheduler | bento.surf" }] }),
  loader: ({ context }) => {
    context.queryClient.prefetchQuery({
      queryKey: ["social-scheduler"],
      queryFn: () => getSocialScheduler(),
    });
  },
  component: SchedulerPage,
});

const RESCHEDULABLE_POST_STATUSES = new Set<SchedulerPost["status"]>([
  "draft",
  "scheduled",
  "failed",
  "partially_failed",
]);
const CALENDAR_POST_DRAG_MIME = "application/x-bento-social-post-id";

// A textarea has no DOM node at its caret. Mirror its text to anchor the account
// picker beside the typed @, even while the composer or textarea is scrolled.
function textareaCaretRect(textarea: HTMLTextAreaElement, cursor: number) {
  const bounds = textarea.getBoundingClientRect();
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  const properties = [
    "boxSizing",
    "width",
    "padding",
    "border",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "lineHeight",
    "letterSpacing",
    "wordSpacing",
    "textIndent",
    "textTransform",
    "tabSize",
    "overflowWrap",
    "wordBreak",
  ] as const;
  for (const property of properties) {
    (mirror.style as unknown as Record<string, string>)[property] = style[property];
  }
  mirror.style.position = "fixed";
  mirror.style.left = `${bounds.left}px`;
  mirror.style.top = `${bounds.top}px`;
  mirror.style.width = `${bounds.width}px`;
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.textContent = textarea.value.slice(0, cursor);
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const caret = marker.getBoundingClientRect();
  mirror.remove();
  const lineHeight =
    Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.4 || 24;
  return {
    left: caret.width || caret.height ? caret.left - textarea.scrollLeft : bounds.left + 16,
    top: caret.width || caret.height ? caret.top - textarea.scrollTop : bounds.top + 16,
    bottom:
      caret.width || caret.height
        ? caret.bottom - textarea.scrollTop
        : bounds.top + 16 + lineHeight,
  };
}

function startCalendarPostDrag(event: DragEvent<HTMLElement>, postId: string) {
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(CALENDAR_POST_DRAG_MIME, postId);
  event.dataTransfer.setData("text/plain", postId);
}

type SchedulerWebMcpState = Awaited<ReturnType<typeof getSocialScheduler>>;
type SchedulerPostMove = { id: string; scheduledAt: string | null };

function schedulerWebMcpSummary(data: SchedulerWebMcpState | undefined) {
  return {
    locked: Boolean(data?.locked),
    postingSchedule: data?.postingSchedule ?? null,
    connections: (data?.connections ?? []).slice(0, 100).map((connection: SchedulerConnection) => ({
      id: connection.id,
      provider: connection.provider,
      handle: connection.handle,
      displayName: connection.displayName,
      status: connection.status,
      canPublish: connection.canPublish,
      publishBlockReason: connection.publishBlockReason,
    })),
    posts: (data?.posts ?? []).slice(0, 100).map((post: SchedulerPost) => ({
      id: post.id,
      body: post.body,
      title: post.title,
      scheduledAt: post.scheduledAt,
      timezone: post.timezone,
      status: post.status,
      media: post.media.map((item: SchedulerMedia) => ({
        name: item.name,
        mimeType: item.mimeType,
      })),
      targets: post.targets.map((target: SchedulerPost["targets"][number]) => ({
        connectionId: target.connectionId,
        provider: target.provider,
        status: target.status,
        errorMessage: target.errorMessage,
        publishedAt: target.publishedAt,
      })),
    })),
  };
}

export function createSchedulerWebMcpTools({
  data,
  onData,
  onAvatar,
}: {
  data: SchedulerWebMcpState | undefined;
  onData: (next: SchedulerWebMcpState) => void;
  onAvatar: (result: { id: string; avatarUrl: string }) => void;
}): WebMcpTool[] {
  const id = { type: "string", format: "uuid" };
  const schedule = {
    type: "object",
    additionalProperties: false,
    properties: {
      timezone: { type: "string", minLength: 1, maxLength: 100 },
      slots: {
        type: "array",
        maxItems: 70,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            day: { type: "integer", minimum: 0, maximum: 6 },
            time: { type: "string", pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" },
          },
          required: ["day", "time"],
        },
      },
      naturalOffset: { type: "boolean" },
    },
    required: ["timezone", "slots", "naturalOffset"],
  };
  return [
    {
      name: "bento_get_scheduler_workspace",
      title: "Get scheduler workspace",
      description:
        "Returns posting times, connected-account readiness, and bounded post lifecycle state without media storage URLs or keys.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: () =>
        webMcpResult("Loaded the social scheduler workspace.", {
          scheduler: schedulerWebMcpSummary(data),
        }),
    },
    {
      name: "bento_manage_scheduler",
      title: "Manage scheduler lifecycle",
      description:
        "Saves posting times or reschedules, retries failed destinations, moves to draft, duplicates, cancels, deletes, or repairs a scheduler item after browser approval.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          action: {
            type: "string",
            enum: [
              "save_posting_schedule",
              "reschedule_post",
              "retry_post",
              "move_to_draft",
              "duplicate_post",
              "cancel_post",
              "delete_post",
              "refresh_avatar",
            ],
          },
          id,
          scheduledAt: { type: "string", format: "date-time" },
          timezone: { type: "string", minLength: 1, maxLength: 100 },
          schedule,
        },
        required: ["action"],
        oneOf: [
          {
            properties: { action: { const: "save_posting_schedule" } },
            required: ["action", "schedule"],
          },
          {
            properties: { action: { const: "reschedule_post" } },
            required: ["action", "id", "scheduledAt"],
          },
          ...[
            "move_to_draft",
            "retry_post",
            "duplicate_post",
            "cancel_post",
            "delete_post",
            "refresh_avatar",
          ].map((action) => ({
            properties: { action: { const: action } },
            required: ["action", "id"],
          })),
        ],
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute: async (input, { signal }) => {
        signal.throwIfAborted();
        const action = String(input.action || "");
        await requireWebMcpUserConfirmation("Manage scheduler lifecycle", input);
        signal.throwIfAborted();
        if (action === "refresh_avatar") {
          const result = await refreshSocialConnectionAvatar({ data: { id: String(input.id) } });
          signal.throwIfAborted();
          onAvatar(result);
          return webMcpResult("Repaired the connected-account avatar.", {
            connectionId: result.id,
            repaired: true,
          });
        }
        let next: SchedulerWebMcpState;
        if (action === "save_posting_schedule") {
          next = await savePostingSchedule({ data: input.schedule as PostingSchedule });
        } else if (action === "reschedule_post") {
          next = await rescheduleSocialPost({
            data: {
              id: String(input.id),
              scheduledAt: String(input.scheduledAt),
              ...(typeof input.timezone === "string" ? { timezone: input.timezone } : {}),
            },
          });
        } else if (action === "duplicate_post") {
          next = await duplicateSocialPost({ data: { id: String(input.id) } });
        } else if (action === "retry_post") {
          next = await retryFailedSocialPost({ data: { id: String(input.id) } });
        } else if (action === "move_to_draft") {
          next = await moveSocialPostToDraft({ data: { id: String(input.id) } });
        } else if (action === "cancel_post") {
          next = await cancelSocialPost({ data: { id: String(input.id) } });
        } else if (action === "delete_post") {
          next = await deleteSocialPost({ data: { id: String(input.id) } });
        } else {
          throw new Error("Choose a supported scheduler action.");
        }
        signal.throwIfAborted();
        onData(next);
        return webMcpResult("Updated the social scheduler.", {
          action,
          postId: typeof input.id === "string" ? input.id : null,
          scheduler: schedulerWebMcpSummary(next),
        });
      },
    },
    {
      name: "bento_get_tiktok_creator_info",
      title: "Get TikTok posting options",
      description:
        "Loads current TikTok privacy and interaction constraints for selected connected accounts.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          connectionIds: { type: "array", minItems: 1, maxItems: 2, items: id },
        },
        required: ["connectionIds"],
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: async (input, { signal }) => {
        signal.throwIfAborted();
        const result = await getTikTokCreatorInfo({
          data: { connectionIds: input.connectionIds as string[] },
        });
        signal.throwIfAborted();
        return webMcpResult("Loaded TikTok posting options.", { creators: result });
      },
    },
    {
      name: "bento_get_reddit_communities",
      title: "Get Reddit communities",
      description: "Lists communities available to one connected Reddit account.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: { connectionId: id },
        required: ["connectionId"],
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: async (input, { signal }) => {
        signal.throwIfAborted();
        const result = await getRedditCommunities({
          data: { connectionId: String(input.connectionId) },
        });
        signal.throwIfAborted();
        return webMcpResult("Loaded Reddit communities.", { communities: result });
      },
    },
  ];
}

function isSchedulerDocument(mimeType: string) {
  return (
    mimeType === "application/pdf" ||
    mimeType === "application/msword" ||
    mimeType === "application/vnd.ms-powerpoint" ||
    mimeType.includes("wordprocessingml") ||
    mimeType.includes("presentationml")
  );
}

function defaultScheduleInput(timeZone: string, now = new Date()) {
  return isoToZonedDateTimeInput(new Date(now.getTime() + 30 * 60_000).toISOString(), timeZone);
}

function minimumScheduleInput(timeZone: string, now = new Date()) {
  return isoToZonedDateTimeInput(new Date(now.getTime() + 60_000).toISOString(), timeZone);
}

const PROVIDER_ICONS: Record<SocialProvider, ComponentType<{ className?: string }>> = {
  instagram: SiInstagram,
  facebook: SiFacebook,
  threads: SiThreads,
  tiktok: SiTiktok,
  linkedin: FaLinkedinIn,
  twitter: SiXLogo,
  youtube: SiYoutube,
  reddit: SiReddit,
};
const ACTIVE_PLATFORM_COLORS: Record<SocialProvider, string> = {
  instagram: "bg-pink-50 text-pink-600 ring-pink-300",
  facebook: "bg-blue-50 text-blue-600 ring-blue-300",
  threads: "bg-zinc-100 text-zinc-950 ring-zinc-400",
  tiktok: "bg-cyan-50 text-zinc-950 ring-cyan-400",
  linkedin: "bg-sky-50 text-sky-700 ring-sky-300",
  twitter: "bg-zinc-100 text-zinc-950 ring-zinc-400",
  youtube: "bg-red-50 text-red-600 ring-red-300",
  reddit: "bg-orange-50 text-orange-600 ring-orange-300",
};

const TIKTOK_PRIVACY_LABELS: Record<string, string> = {
  SELF_ONLY: "Only me",
  MUTUAL_FOLLOW_FRIENDS: "Friends",
  FOLLOWER_OF_CREATOR: "Followers",
  PUBLIC_TO_EVERYONE: "Everyone",
};

const ENGAGEMENT_NUMBER_FORMATTER = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});

type SchedulerComposeFingerprintInput = {
  body: string;
  title: string;
  scheduledAt: string;
  selected: string[];
  media: SchedulerMedia[];
  providerSettings: SocialProviderSettings;
  connectionOverrides?: Record<
    string,
    {
      bodyOverride?: string;
      mentions?: unknown[];
      xCommunity?: XCommunity | null;
      threadReplies?: string[] | null;
      firstComment?: string | null;
    }
  >;
};

type PendingThumbnail = {
  previewUrl: string;
  file: File | null;
  uploaded: SchedulerMedia | null;
};

function pendingThumbnailMedia(value: PendingThumbnail | null): SchedulerMedia | null {
  if (!value) return null;
  if (value.uploaded) return value.uploaded;
  return {
    key: `local:${value.file?.name || "thumbnail.jpg"}`,
    url: value.previewUrl,
    name: value.file?.name || "thumbnail.jpg",
    mimeType: value.file?.type || "image/jpeg",
    size: value.file?.size || 0,
  };
}

function revokePendingThumbnail(value: PendingThumbnail | null) {
  if (value?.file && value.previewUrl.startsWith("blob:")) URL.revokeObjectURL(value.previewUrl);
}

export function schedulerComposeFingerprint(input: SchedulerComposeFingerprintInput) {
  return JSON.stringify({
    body: input.body,
    title: input.title,
    scheduledAt: input.scheduledAt,
    selected: [...input.selected].sort(),
    media: input.media.map(({ key, url, name, mimeType, size }) => ({
      key,
      url,
      name,
      mimeType,
      size,
    })),
    providerSettings: input.providerSettings,
    connectionOverrides: input.connectionOverrides,
  });
}

export function createAvatarRepairHandler(input: {
  refresh: (id: string) => Promise<{ id: string; avatarUrl: string }>;
  onSuccess: (result: { id: string; avatarUrl: string }) => void;
  now?: () => number;
  retryDelayMs?: number;
}) {
  const inFlight = new Map<string, Promise<void>>();
  const retryAfter = new Map<string, number>();
  const now = input.now ?? Date.now;
  const retryDelayMs = input.retryDelayMs ?? 30_000;

  return (id: string) => {
    const existing = inFlight.get(id);
    if (existing) return existing;
    if ((retryAfter.get(id) ?? 0) > now()) return Promise.resolve();

    const request = input
      .refresh(id)
      .then((result) => {
        retryAfter.delete(id);
        input.onSuccess(result);
      })
      .catch(() => {
        retryAfter.set(id, now() + retryDelayMs);
      })
      .finally(() => {
        inFlight.delete(id);
      });
    inFlight.set(id, request);
    return request;
  };
}

const PublishedMetaPosts = lazy(() => import("@/components/scheduler/MetaManagement"));
function SchedulerPage() {
  const queryClient = useQueryClient();
  const activity = usePageActivity();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["social-scheduler"],
    queryFn: () => getSocialScheduler(),
    refetchInterval: (query) =>
      query.state.error ? false : schedulerPollInterval(query.state.data?.posts, activity),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const repairAvatar = useMemo(
    () =>
      createAvatarRepairHandler({
        refresh: (id) => refreshSocialConnectionAvatar({ data: { id } }),
        onSuccess: ({ id, avatarUrl }) =>
          queryClient.setQueryData(["social-scheduler"], (current: typeof data) =>
            current
              ? {
                  ...current,
                  connections: current.connections.map((connection: SchedulerConnection) =>
                    connection.id === id ? { ...connection, avatarUrl } : connection,
                  ),
                }
              : current,
          ),
      }),
    [queryClient],
  );
  const schedulerWebMcpTools = useMemo(
    () =>
      createSchedulerWebMcpTools({
        data,
        onData: (next) => queryClient.setQueryData(["social-scheduler"], next),
        onAvatar: ({ id, avatarUrl }) =>
          queryClient.setQueryData(["social-scheduler"], (current: typeof data) =>
            current
              ? {
                  ...current,
                  connections: current.connections.map((connection: SchedulerConnection) =>
                    connection.id === id ? { ...connection, avatarUrl } : connection,
                  ),
                }
              : current,
          ),
      }),
    [data, queryClient],
  );
  useWebMcpTools(schedulerWebMcpTools);
  const [body, setBody] = useState("");
  const [title, setTitle] = useState("");
  const [sync, setSync] = useState(true);
  const [bodyOverrides, setBodyOverrides] = useState<Record<string, string>>({});
  const [accountMentions, setAccountMentions] = useState<Record<string, unknown[]>>({});
  const [editorConnectionId, setEditorConnectionId] = useState("");
  const [platformTitles, setPlatformTitles] = useState<Partial<Record<SocialProvider, string>>>({});
  const [scheduledAt, setScheduledAt] = useState(defaultScheduleTime);
  const [selected, setSelected] = useState<string[]>([]);
  const [media, setMedia] = useState<SchedulerMedia[]>([]);
  const [mediaUploading, setUploading] = useState(false);
  const [mixingReelAudio, setMixingReelAudio] = useState(false);
  const uploading = mediaUploading || mixingReelAudio;
  const [mediaProgress, setMediaProgress] = useState<{
    label: string;
    name: string;
    fraction: number;
  } | null>(null);
  const mediaUploadController = useRef<AbortController | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [tiktokPrivacy, setTiktokPrivacy] = useState("");
  const [tiktokAllowComment, setTiktokAllowComment] = useState(false);
  const [tiktokAllowDuet, setTiktokAllowDuet] = useState(false);
  const [tiktokAllowStitch, setTiktokAllowStitch] = useState(false);
  const [tiktokCommercial, setTiktokCommercial] = useState(false);
  const [tiktokOwnBrand, setTiktokOwnBrand] = useState(false);
  const [tiktokBrandedContent, setTiktokBrandedContent] = useState(false);
  const [tiktokAiGenerated, setTiktokAiGenerated] = useState(false);
  const [youtubePrivacy, setYoutubePrivacy] = useState("private");
  const [youtubeOptions, setYoutubeOptions] = useState<Partial<YouTubeUploadSettings>>({});
  const [youtubeDescription, setYoutubeDescription] = useState("");
  const [youtubeThumbnail, setYoutubeThumbnail] = useState<PendingThumbnail | null>(null);
  const [youtubeFrameMs, setYoutubeFrameMs] = useState(1_000);
  const [videoMeta, setVideoMeta] = useState<YouTubeVideoMeta | null>(null);
  const [instagramCatalogAudio, setInstagramCatalogAudio] = useState<InstagramCatalogAudio | null>(
    null,
  );
  const [instagramReelAudio, setInstagramReelAudio] = useState<InstagramReelAudio | null>(null);
  const [instagramCover, setInstagramCover] = useState<PendingThumbnail | null>(null);
  const [instagramFrameMs, setInstagramFrameMs] = useState(1_000);
  const coverCaptureSequence = useRef(0);
  const [instagramTrialReel, setInstagramTrialReel] = useState(false);
  const [instagramAiGenerated, setInstagramAiGenerated] = useState(false);
  const [autoDmEnabled, setAutoDmEnabled] = useState(false);
  const [postAutoDms, setPostAutoDms] = useState(() => ({
    twitter: scheduledPostAutoDmDraft("twitter"),
    facebook: scheduledPostAutoDmDraft("facebook"),
  }));
  const [autoDmTrigger, setAutoDmTrigger] = useState<"comment_keyword" | "any_comment">(
    "comment_keyword",
  );
  const [autoDmKeyword, setAutoDmKeyword] = useState(autoDmDefaults.keyword);
  const [autoDmExcludedKeywords, setAutoDmExcludedKeywords] = useState("");
  const [autoDmMatchType, setAutoDmMatchType] = useState<"contains" | "exact">("contains");
  const [autoDmOpening, setAutoDmOpening] = useState(autoDmDefaults.openingMessage);
  const [autoDmReply, setAutoDmReply] = useState(autoDmDefaults.replyMessage);
  const [autoDmButton, setAutoDmButton] = useState(autoDmDefaults.confirmationButtonLabel);
  const [autoDmPublicReply, setAutoDmPublicReply] = useState(false);
  const [autoDmPublicReplies, setAutoDmPublicReplies] = useState<string[]>([
    ...autoDmDefaults.publicReplyMessages,
  ]);
  const [autoDmEmail, setAutoDmEmail] = useState(false);
  const [autoDmEmailPrompt, setAutoDmEmailPrompt] = useState(autoDmDefaults.emailPromptMessage);
  const [autoDmFollow, setAutoDmFollow] = useState(false);
  const [autoDmFollowPrompt, setAutoDmFollowPrompt] = useState(autoDmDefaults.followPromptMessage);
  const [autoDmFollowChecks, setAutoDmFollowChecks] = useState(3);
  const [autoDmFollowFail, setAutoDmFollowFail] = useState<"send_anyway" | "withhold">(
    "send_anyway",
  );
  const [autoDmLinkLabel, setAutoDmLinkLabel] = useState("");
  const [autoDmLinkUrl, setAutoDmLinkUrl] = useState("");
  const [reposts, setReposts] = useState(() => ({
    twitter: repostPreferences(null),
    linkedin: repostPreferences(null),
  }));
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [autosaveError, setAutosaveError] = useState<string | null>(null);
  const [instagramGraduationStrategy, setInstagramGraduationStrategy] =
    useState<InstagramTrialGraduationStrategy>("MANUAL");
  const [tiktokCoverMs, setTiktokCoverMs] = useState(1_000);
  const [redditCommunity, setRedditCommunity] = useState("");
  const [redditKind, setRedditKind] = useState<"self" | "link">("self");
  const [xCommunities, setXCommunities] = useState<Record<string, XCommunity | null>>({});
  const [threadReplies, setThreadReplies] = useState<Record<string, string[] | null>>({});
  const [firstComments, setFirstComments] = useState<Record<string, string>>({});
  const [xPostKind, setXPostKind] = useState<"post" | "article">("post");
  const [xArticle, setXArticle] = useState<XArticleDocument>({
    cover: null,
    blocks: [{ kind: "text", type: "unstyled", text: "" }],
  });
  const [redditUrl, setRedditUrl] = useState("");
  const [composeOpen, setComposeOpen] = useState(false);
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [composeWasOpenedForEdit, setComposeWasOpenedForEdit] = useState(false);
  const [editingPostStatus, setEditingPostStatus] = useState<SchedulerPost["status"] | null>(null);
  const [autosaveStatus, setAutosaveStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const [savedProviderSettings, setSavedProviderSettings] = useState<SocialProviderSettings>({});
  const mentionTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composeDialogRef = useRef<HTMLDivElement | null>(null);
  const [mentionRange, setMentionRange] = useState<{
    provider: SocialProvider | null;
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [mentionSearch, setMentionSearch] = useState("");
  const [mentionSelection, setMentionSelection] = useState(0);
  const [mentionPopup, setMentionPopup] = useState<{
    left: number;
    top: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const [postingSettingsOpen, setPostingSettingsOpen] = useState(false);
  const { postId: requestedPostId, view: requestedView } = Route.useSearch();
  const [postListView, setPostListView] = useState<"drafts" | "published">(
    requestedView ?? "drafts",
  );
  const [publishingPostId, setPublishingPostId] = useState<string | null>(null);
  const [viewingPostId, setViewingPostId] = useState<string | null>(null);
  const [postPendingDelete, setPostPendingDelete] = useState<SchedulerPost | null>(null);
  const [draftDropActive, setDraftDropActive] = useState(false);
  const draftDragDepth = useRef(0);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const youtubeThumbInputRef = useRef<HTMLInputElement>(null);
  const instagramCoverInputRef = useRef<HTMLInputElement>(null);
  const initialComposeFingerprintRef = useRef<string | null>(null);
  const autosavedFingerprintRef = useRef<string | null>(null);
  const failedAutosaveFingerprintRef = useRef<string | null>(null);
  const autosaveInFlightRef = useRef(false);
  const youtubeThumbnailRef = useRef<PendingThumbnail | null>(null);
  const instagramCoverRef = useRef<PendingThumbnail | null>(null);
  const schedulerTimeZone = data?.postingSchedule.timezone || browserTimeZone();
  const lastUsedSettings = useMemo(() => {
    const settings: SocialProviderSettings = {};
    for (const post of data?.posts || []) {
      for (const target of post.targets) {
        if (settings[target.provider]) continue;
        const {
          bodyOverride: _body,
          titleOverride: _title,
          thumbnail: _thumbnail,
          cover: _cover,
          description: _description,
          article: _article,
          ...preferences
        } = target.providerSettings || {};
        settings[target.provider] =
          target.provider === "youtube"
            ? Object.fromEntries(
                Object.entries(preferences).filter(
                  ([key]) =>
                    ![
                      "tags",
                      "publishAt",
                      "recordingDate",
                      "localizations",
                      "captions",
                      "playlistIds",
                      "brandPartner",
                      "youtubeAttachmentReceipts",
                    ].includes(key),
                ),
              )
            : preferences;
      }
    }
    return settings;
  }, [data?.posts]);

  const replacePendingThumbnail = useCallback(
    (target: "youtube" | "instagram", next: PendingThumbnail | null) => {
      const setter = target === "youtube" ? setYoutubeThumbnail : setInstagramCover;
      setter((current) => {
        if (current?.previewUrl !== next?.previewUrl) revokePendingThumbnail(current);
        return next;
      });
    },
    [],
  );

  const materializeThumbnail = useCallback(
    async (value: PendingThumbnail | null, target: "youtube" | "instagram") => {
      if (!value) return null;
      if (value.uploaded) return value.uploaded;
      if (!value.file) return null;
      setUploading(true);
      try {
        const uploaded = await uploadFileResult(value.file, "image", { optimize: false });
        if (!uploaded.publicUrl) throw new Error("Upload failed");
        const item = { ...uploaded, url: uploaded.publicUrl };
        replacePendingThumbnail(target, { ...value, uploaded: item });
        return item;
      } finally {
        setUploading(false);
      }
    },
    [replacePendingThumbnail],
  );

  useEffect(() => {
    youtubeThumbnailRef.current = youtubeThumbnail;
  }, [youtubeThumbnail]);
  useEffect(() => {
    instagramCoverRef.current = instagramCover;
  }, [instagramCover]);
  useEffect(
    () => () => {
      revokePendingThumbnail(youtubeThumbnailRef.current);
      revokePendingThumbnail(instagramCoverRef.current);
    },
    [],
  );

  const resetComposeForm = (preferences = lastUsedSettings) => {
    initialComposeFingerprintRef.current = null;
    autosavedFingerprintRef.current = null;
    failedAutosaveFingerprintRef.current = null;
    setAutosaveStatus("idle");
    setBody("");
    setTitle("");
    setMentionRange(null);
    setMentionSearch("");
    setSync(true);
    setBodyOverrides({});
    setPlatformTitles({});
    setMedia([]);
    setInstagramReelAudio(null);
    setInstagramCatalogAudio(null);
    setMediaPickerOpen(false);
    setEditorConnectionId("");
    setAccountMentions({});
    setXCommunities({});
    setSelected([]);
    setScheduledAt(defaultScheduleInput(schedulerTimeZone));
    const tiktok = preferences.tiktok || {};
    const youtube = preferences.youtube || {};
    const instagram = preferences.instagram || {};
    const savedAutoDm = scheduledInstagramAutoDmSchema.safeParse(instagram.scheduledAutoDm);
    setTiktokPrivacy(typeof tiktok.privacyLevel === "string" ? tiktok.privacyLevel : "");
    setTiktokAllowComment(tiktok.disableComment === false);
    setTiktokAllowDuet(tiktok.disableDuet === false);
    setTiktokAllowStitch(tiktok.disableStitch === false);
    setTiktokCommercial(tiktok.commercialContent === true);
    setTiktokOwnBrand(tiktok.brandOrganicToggle === true);
    setTiktokBrandedContent(tiktok.brandContentToggle === true);
    setTiktokAiGenerated(tiktok.isAigc === true);
    setYoutubePrivacy(
      typeof youtube.youtubePrivacy === "string" ? youtube.youtubePrivacy : "private",
    );
    setYoutubeOptions(youtubeOptionsFrom(youtube));
    setYoutubeDescription("");
    replacePendingThumbnail("youtube", null);
    setYoutubeFrameMs(1_000);
    setVideoMeta(null);
    replacePendingThumbnail("instagram", null);
    setInstagramFrameMs(1_000);
    setInstagramTrialReel(instagram.trialReel === true);
    setInstagramAiGenerated(instagram.isAiGenerated === true);
    setAutoDmEnabled(savedAutoDm.success);
    setPostAutoDms({
      twitter: scheduledPostAutoDmDraft("twitter", preferences.twitter?.scheduledAutoDm),
      facebook: scheduledPostAutoDmDraft("facebook", preferences.facebook?.scheduledAutoDm),
    });
    setAutoDmTrigger(savedAutoDm.success ? savedAutoDm.data.triggerType : "comment_keyword");
    setAutoDmKeyword(savedAutoDm.success ? savedAutoDm.data.keyword : autoDmDefaults.keyword);
    setAutoDmExcludedKeywords(
      savedAutoDm.success ? savedAutoDm.data.excludedKeywords.join(", ") : "",
    );
    setAutoDmMatchType(savedAutoDm.success ? savedAutoDm.data.matchType : "contains");
    setAutoDmOpening(
      savedAutoDm.success ? savedAutoDm.data.openingMessage : autoDmDefaults.openingMessage,
    );
    setAutoDmReply(
      savedAutoDm.success ? savedAutoDm.data.replyMessage : autoDmDefaults.replyMessage,
    );
    setAutoDmButton(
      savedAutoDm.success
        ? savedAutoDm.data.confirmationButtonLabel
        : autoDmDefaults.confirmationButtonLabel,
    );
    setAutoDmPublicReply(savedAutoDm.success && savedAutoDm.data.publicReplyEnabled);
    setAutoDmPublicReplies(
      savedAutoDm.success
        ? [...savedAutoDm.data.publicReplyMessages]
        : [...autoDmDefaults.publicReplyMessages],
    );
    setAutoDmEmail(savedAutoDm.success && savedAutoDm.data.emailCaptureEnabled);
    setAutoDmEmailPrompt(
      savedAutoDm.success
        ? savedAutoDm.data.emailPromptMessage || autoDmDefaults.emailPromptMessage
        : autoDmDefaults.emailPromptMessage,
    );
    setAutoDmFollow(savedAutoDm.success && savedAutoDm.data.followGateEnabled);
    setAutoDmFollowPrompt(
      savedAutoDm.success
        ? savedAutoDm.data.followPromptMessage
        : autoDmDefaults.followPromptMessage,
    );
    setAutoDmFollowChecks(savedAutoDm.success ? savedAutoDm.data.followMaxRechecks : 3);
    setAutoDmFollowFail(savedAutoDm.success ? savedAutoDm.data.followFailAction : "send_anyway");
    setAutoDmLinkLabel(savedAutoDm.success ? savedAutoDm.data.replyButtonLabel || "" : "");
    setAutoDmLinkUrl(savedAutoDm.success ? savedAutoDm.data.replyButtonUrl || "" : "");
    setReposts({
      twitter: repostPreferences(preferences.twitter?.autoRepost),
      linkedin: repostPreferences(preferences.linkedin?.autoRepost),
    });
    setSubmitError(null);
    setAutosaveError(null);
    setInstagramGraduationStrategy(
      instagram.graduationStrategy === "SS_PERFORMANCE" ? "SS_PERFORMANCE" : "MANUAL",
    );
    setTiktokCoverMs(
      typeof tiktok.videoCoverTimestampMs === "number" ? tiktok.videoCoverTimestampMs : 1_000,
    );
    setRedditCommunity(
      typeof preferences.reddit?.community === "string" ? preferences.reddit.community : "",
    );
    setRedditKind(preferences.reddit?.kind === "link" ? "link" : "self");
    setXPostKind(preferences.twitter?.kind === "article" ? "article" : "post");
    setThreadReplies({});
    setFirstComments({});
    setXArticle({ cover: null, blocks: [{ kind: "text", type: "unstyled", text: "" }] });
    setRedditUrl("");
    setUploadError(null);
    setEditingPostId(null);
    setComposeWasOpenedForEdit(false);
    setEditingPostStatus(null);
    setSavedProviderSettings(
      Object.fromEntries(
        Object.entries(preferences).map(([provider, settings]) => [
          provider,
          {
            ...settings,
            mentions: [],
          },
        ]),
      ),
    );
  };

  const closeCompose = () => {
    mediaUploadController.current?.abort();
    setMediaProgress(null);
    setDiscardPromptOpen(false);
    setUploadError(null);
    resetComposeForm();
    setComposeOpen(false);
  };

  useEffect(() => () => mediaUploadController.current?.abort(), []);

  const openNewPost = () => {
    resetComposeForm();
    setComposeOpen(true);
  };

  const openComposeForDate = (date: Date, slotTime?: string) => {
    if (data?.locked) return;
    if (!isSchedulableCalendarDay(date, new Date(), schedulerTimeZone)) return;
    if (slotTime) {
      const slotIso = zonedDateTimeInputToIso(
        `${socialCalendarDateKey(date)}T${slotTime}`,
        schedulerTimeZone,
      );
      if (!slotIso || new Date(slotIso).getTime() < Date.now() + 60_000) {
        toast.error("That posting slot has already passed.");
        return;
      }
    }
    resetComposeForm();
    setScheduledAt(
      slotTime
        ? `${socialCalendarDateKey(date)}T${slotTime}`
        : scheduleTimeForDate(date, new Date(), schedulerTimeZone),
    );
    setComposeOpen(true);
  };

  const preparingAgentDraft = useRef(false);
  const openPostForEdit = async (post: SchedulerPost, reuse = false) => {
    if (!reuse && (post.status === "published" || post.status === "partially_failed")) {
      setViewingPostId(post.id);
      return;
    }
    if (data?.locked || (!reuse && !RESCHEDULABLE_POST_STATUSES.has(post.status))) return;
    if (post.agentDraft && post.status === "draft") {
      if (preparingAgentDraft.current) return;
      preparingAgentDraft.current = true;
      const notice = toast.loading("Preparing your draft for review…");
      try {
        const prepared = await prepareSocialAgentDraft({ data: { postId: post.id } });
        post = JSON.parse(prepared.post) as SchedulerPost;
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Visuals could not be prepared. Your saved draft is still available.",
        );
      } finally {
        preparingAgentDraft.current = false;
        toast.dismiss(notice);
      }
    }
    const settings = Object.fromEntries(
      post.targets.map((target) => [target.provider, target.providerSettings || {}]),
    ) as SocialProviderSettings;
    resetComposeForm(settings);
    const tiktok = settings.tiktok || {};
    const youtube = settings.youtube || {};
    const instagram = settings.instagram || {};
    const reddit = settings.reddit || {};
    setEditingPostId(reuse ? null : post.id);
    setComposeWasOpenedForEdit(!reuse);
    setEditingPostStatus(reuse ? null : post.status);
    setSavedProviderSettings(settings);
    setXCommunities(
      Object.fromEntries(
        post.targets
          .filter((target) => target.provider === "twitter" && target.connectionId)
          .map((target) => [
            target.connectionId!,
            xCommunityFromSettings(target.providerSettings || {}),
          ]),
      ),
    );
    setThreadReplies(
      Object.fromEntries(
        post.targets
          .filter((target) => target.connectionId && target.provider === "twitter")
          .map((target) => [target.connectionId!, xThreadReplies(target.providerSettings || {})]),
      ),
    );
    setFirstComments(
      Object.fromEntries(
        post.targets
          .filter((target) => target.connectionId && target.provider === "linkedin")
          .map((target) => [
            target.connectionId!,
            typeof target.providerSettings?.firstComment === "string"
              ? target.providerSettings.firstComment
              : "",
          ]),
      ),
    );
    setBody(post.body);
    setTitle(post.title || "");
    const savedBodyOverrides = Object.fromEntries(
      post.targets.flatMap((target) =>
        target.connectionId && typeof target.providerSettings?.bodyOverride === "string"
          ? [[target.connectionId, target.providerSettings.bodyOverride]]
          : [],
      ),
    ) as Partial<Record<SocialProvider, string>>;
    const savedTitles = Object.fromEntries(
      post.targets.flatMap((target) =>
        typeof target.providerSettings?.titleOverride === "string"
          ? [[target.provider, target.providerSettings.titleOverride]]
          : [],
      ),
    ) as Partial<Record<SocialProvider, string>>;
    setSync(Object.keys(savedBodyOverrides).length === 0);
    setBodyOverrides(savedBodyOverrides);
    setAccountMentions(
      Object.fromEntries(
        post.targets.flatMap((target) =>
          target.connectionId
            ? [
                [
                  target.connectionId,
                  Array.isArray(target.providerSettings?.mentions)
                    ? target.providerSettings.mentions
                    : [],
                ],
              ]
            : [],
        ),
      ),
    );
    setEditorConnectionId(post.targets[0]?.connectionId || "");
    setPlatformTitles(savedTitles);
    setMedia(post.media);
    setInstagramReelAudio(instagramReelAudioFor(post.media, instagram.reelAudio));
    const catalogAudio = instagramCatalogAudioSchema.safeParse(instagram.catalogAudio);
    setInstagramCatalogAudio(catalogAudio.success ? catalogAudio.data : null);
    setSelected(
      post.targets.flatMap((target) => (target.connectionId ? [target.connectionId] : [])),
    );
    setScheduledAt(
      post.scheduledAt && !reuse
        ? isoToZonedDateTimeInput(post.scheduledAt, schedulerTimeZone)
        : defaultScheduleInput(schedulerTimeZone),
    );
    if (typeof tiktok.privacyLevel === "string") setTiktokPrivacy(tiktok.privacyLevel);
    setTiktokAllowComment(tiktok.disableComment === false);
    setTiktokAllowDuet(tiktok.disableDuet === false);
    setTiktokAllowStitch(tiktok.disableStitch === false);
    setTiktokCommercial(tiktok.commercialContent === true);
    setTiktokOwnBrand(tiktok.brandOrganicToggle === true);
    setTiktokBrandedContent(tiktok.brandContentToggle === true);
    setTiktokAiGenerated(tiktok.isAigc === true);
    if (typeof tiktok.videoCoverTimestampMs === "number")
      setTiktokCoverMs(tiktok.videoCoverTimestampMs);
    setYoutubeOptions(youtubeOptionsFrom(youtube));
    setYoutubePrivacy(typeof youtube.youtubePrivacy === "string" ? youtube.youtubePrivacy : "");
    if (typeof youtube.description === "string") setYoutubeDescription(youtube.description);
    setInstagramTrialReel(instagram.trialReel === true);
    setInstagramAiGenerated(instagram.isAiGenerated === true);
    const scheduledAutoDm = scheduledInstagramAutoDmSchema.safeParse(instagram.scheduledAutoDm);
    if (scheduledAutoDm.success) {
      setAutoDmEnabled(true);
      setAutoDmTrigger(scheduledAutoDm.data.triggerType);
      setAutoDmKeyword(scheduledAutoDm.data.keyword);
      setAutoDmExcludedKeywords(scheduledAutoDm.data.excludedKeywords.join(", "));
      setAutoDmMatchType(scheduledAutoDm.data.matchType);
      setAutoDmOpening(scheduledAutoDm.data.openingMessage);
      setAutoDmReply(scheduledAutoDm.data.replyMessage);
      setAutoDmButton(scheduledAutoDm.data.confirmationButtonLabel);
      setAutoDmPublicReply(scheduledAutoDm.data.publicReplyEnabled);
      setAutoDmPublicReplies([...scheduledAutoDm.data.publicReplyMessages]);
      setAutoDmEmail(scheduledAutoDm.data.emailCaptureEnabled);
      setAutoDmEmailPrompt(
        scheduledAutoDm.data.emailPromptMessage || autoDmDefaults.emailPromptMessage,
      );
      setAutoDmFollow(scheduledAutoDm.data.followGateEnabled);
      setAutoDmFollowPrompt(scheduledAutoDm.data.followPromptMessage);
      setAutoDmFollowChecks(scheduledAutoDm.data.followMaxRechecks);
      setAutoDmFollowFail(scheduledAutoDm.data.followFailAction);
      setAutoDmLinkLabel(scheduledAutoDm.data.replyButtonLabel || "");
      setAutoDmLinkUrl(scheduledAutoDm.data.replyButtonUrl || "");
    }
    if (
      instagram.graduationStrategy === "MANUAL" ||
      instagram.graduationStrategy === "SS_PERFORMANCE"
    ) {
      setInstagramGraduationStrategy(instagram.graduationStrategy);
    }
    if (typeof reddit.community === "string") setRedditCommunity(reddit.community);
    if (reddit.kind === "link" || reddit.kind === "self") setRedditKind(reddit.kind);
    if (settings.twitter?.kind === "article") setXPostKind("article");
    if (settings.twitter?.kind === "article")
      setXArticle(
        xArticleDocument(settings.twitter.article) || {
          cover: null,
          blocks: post.body
            .split(/\r?\n/)
            .map((text) => ({ kind: "text", type: "unstyled", text })),
        },
      );
    if (typeof reddit.url === "string") setRedditUrl(reddit.url);
    setViewingPostId(null);
    setComposeOpen(true);
  };

  const deepLinkedPost = useQuery({
    queryKey: ["social-scheduler-post", requestedPostId],
    queryFn: () => getSocialDraftById({ data: { postId: requestedPostId! } }),
    enabled: Boolean(requestedPostId),
  });
  useEffect(() => {
    if (deepLinkedPost.error)
      toast.error(
        deepLinkedPost.error instanceof Error
          ? deepLinkedPost.error.message
          : "This scheduler draft is unavailable.",
      );
  }, [deepLinkedPost.error]);
  const openedDeepLink = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedPostId || !data || openedDeepLink.current === requestedPostId) return;
    const requestedPost = deepLinkedPost.data
      ? (JSON.parse(deepLinkedPost.data.post) as SchedulerPost)
      : undefined;
    if (!requestedPost) return;
    openedDeepLink.current = requestedPostId;
    openPostForEdit(requestedPost);
    // Hydrate an explicitly requested owned post only once, never reset unsaved edits on refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedPostId, data, deepLinkedPost.data]);

  const selectedConnections = useMemo<SchedulerConnection[]>(
    () =>
      (data?.connections || []).filter((connection: SchedulerConnection) =>
        selected.includes(connection.id),
      ),
    [data?.connections, selected],
  );
  const activeConnection =
    selectedConnections.find((connection) => connection.id === editorConnectionId) ||
    selectedConnections[0] ||
    null;
  const activeProvider = activeConnection?.provider;
  const activeProviders = activeProvider ? [activeProvider] : [];
  const editorBody = activeProvider && !sync ? (bodyOverrides[activeConnection!.id] ?? body) : body;
  useEffect(() => {
    if (!mentionRange || (mentionRange.provider ?? null) === (activeProvider ?? null)) return;
    setMentionRange(
      mentionRange.provider === null && activeProvider
        ? { ...mentionRange, provider: activeProvider }
        : null,
    );
  }, [activeProvider, mentionRange]);
  useEffect(() => {
    const timer = window.setTimeout(() => setMentionSearch(mentionRange?.query || ""), 450);
    return () => window.clearTimeout(timer);
  }, [mentionRange?.query]);
  useLayoutEffect(() => {
    const textarea = mentionTextareaRef.current;
    const dialog = composeDialogRef.current;
    if (!composeOpen || !mentionRange || !textarea || !dialog) {
      setMentionPopup(null);
      return;
    }
    let frame: number | null = null;
    const schedulePosition = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(position);
    };
    const position = () => {
      frame = null;
      const caret = textareaCaretRect(textarea, mentionRange.start);
      const bounds = dialog.getBoundingClientRect();
      const viewportBottom = window.visualViewport
        ? window.visualViewport.offsetTop + window.visualViewport.height
        : window.innerHeight;
      const placement = socialMentionPopupPlacement(caret, bounds, viewportBottom);
      const { availableBelow } = placement;
      if (availableBelow < 220) {
        for (
          let scroller: HTMLElement | null = textarea;
          scroller && scroller !== dialog;
          scroller = scroller.parentElement
        ) {
          if (
            scroller.scrollHeight > scroller.clientHeight + scroller.scrollTop + 1 &&
            /auto|scroll/.test(window.getComputedStyle(scroller).overflowY)
          ) {
            const previous = scroller.scrollTop;
            scroller.scrollBy({ top: 220 - availableBelow, behavior: "instant" });
            if (scroller.scrollTop !== previous) schedulePosition();
            break;
          }
        }
      }
      setMentionPopup(placement);
    };
    position();
    const observer = new ResizeObserver(schedulePosition);
    observer.observe(dialog);
    observer.observe(textarea);
    schedulePosition();
    window.addEventListener("resize", schedulePosition);
    window.visualViewport?.addEventListener("resize", schedulePosition);
    window.visualViewport?.addEventListener("scroll", schedulePosition);
    document.addEventListener("scroll", schedulePosition, true);
    textarea.addEventListener("scroll", schedulePosition);
    return () => {
      observer.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedulePosition);
      window.visualViewport?.removeEventListener("resize", schedulePosition);
      window.visualViewport?.removeEventListener("scroll", schedulePosition);
      document.removeEventListener("scroll", schedulePosition, true);
      textarea.removeEventListener("scroll", schedulePosition);
    };
  }, [composeOpen, mentionRange]);
  const mentionLookup = useQuery({
    queryKey: ["social-mention-lookup", activeConnection?.id, mentionSearch],
    queryFn: () =>
      searchSocialMentions({
        data: {
          connectionId: activeConnection!.id,
          query: mentionSearch,
        },
      }),
    enabled: Boolean(
      composeOpen &&
      activeConnection &&
      mentionRange?.provider === activeProvider &&
      mentionRange?.query === mentionSearch &&
      mentionSearch.trim().length >= 3,
    ),
    staleTime: 30 * 60_000,
    retry: false,
  });
  const manualMention = useMemo<SocialMentionSuggestion | null>(() => {
    if (!activeProvider || !mentionRange?.query || mentionRange.query.trim().length < 3)
      return null;
    const query = mentionRange.query.trim();
    if (activeProvider === "twitter" && !/^[A-Za-z0-9_]{1,15}$/.test(query)) return null;
    if (
      !/^[\p{L}\p{N}_.-]{1,60}$/u.test(query) &&
      !(
        ["facebook", "linkedin"].includes(activeProvider) && /^[\p{L}\p{N}_. -]{1,60}$/u.test(query)
      )
    )
      return null;
    return {
      provider: activeProvider,
      id: query,
      name: query,
      handle: query,
      kind: "handle",
      verified: false,
      detail: "Insert as text; the platform has not verified this account.",
    };
  }, [activeProvider, mentionRange?.query]);
  const mentionCandidates = [
    ...((mentionRange?.query === mentionSearch ? mentionLookup.data?.items : []) || []),
    ...(manualMention ? [manualMention] : []),
  ];
  const seenMentionHandles = new Set<string>();
  const mentionOptions = mentionCandidates
    .filter((item) => {
      const key = item.handle
        ? `${item.provider}:handle:${item.handle.toLowerCase()}`
        : `${item.provider}:id:${item.id}`;
      if (seenMentionHandles.has(key)) return false;
      seenMentionHandles.add(key);
      return true;
    })
    .slice(0, 3);
  const youtubeTitleSynced =
    sync &&
    selectedConnections.some((connection) => connection.provider === "youtube") &&
    selectedConnections.some((connection) => connection.provider !== "youtube");
  const syncedYoutubeTitle = youtubeTitleSynced ? body : title;
  const editorTitle = activeProvider
    ? activeProvider === "youtube" && youtubeTitleSynced
      ? syncedYoutubeTitle
      : (platformTitles[activeProvider] ??
        (activeProvider === "youtube" ? syncedYoutubeTitle : title))
    : title;
  const connectedProviders = selectedConnections.map((connection) => connection.provider);
  const selectedXConnection =
    activeConnection?.provider === "twitter"
      ? activeConnection
      : selectedConnections.find((connection) => connection.provider === "twitter");
  const isXArticle = Boolean(activeProvider === "twitter" && xPostKind === "article");
  const instagramSelected = connectedProviders.includes("instagram");
  const usesCaption = schedulerUsesCaption(connectedProviders);
  const currentMentions = activeProvider
    ? validSocialMentions(
        activeProvider === "youtube" && usesCaption ? youtubeDescription : editorBody,
        activeProvider,
        savedProviderSettings[activeProvider]?.mentions,
      )
    : [];
  const hasVideo = media.some((item) => item.mimeType.startsWith("video/"));
  const primaryVideo = media.find((item) => item.mimeType.startsWith("video/")) || null;
  const needsYouTubeTitle = connectedProviders.includes("youtube");
  const tiktokSelected = connectedProviders.includes("tiktok");
  const selectedTikTokConnectionIds = useMemo(
    () =>
      selectedConnections
        .filter((connection) => connection.provider === "tiktok")
        .map((connection) => connection.id)
        .sort(),
    [selectedConnections],
  );
  const tiktokCreatorInfo = useQuery({
    queryKey: ["tiktok-creator-info", selectedTikTokConnectionIds],
    queryFn: () => getTikTokCreatorInfo({ data: { connectionIds: selectedTikTokConnectionIds } }),
    enabled: composeOpen && selectedTikTokConnectionIds.length > 0,
    staleTime: 60_000,
    retry: 1,
  });
  const tiktokPrivacyOptions = useMemo(() => {
    const creators = tiktokCreatorInfo.data || [];
    if (!creators.length) return [];
    return creators
      .slice(1)
      .reduce(
        (options, creator) =>
          options.filter((option: string) => creator.privacyLevelOptions.includes(option)),
        [...creators[0].privacyLevelOptions],
      );
  }, [tiktokCreatorInfo.data]);
  const tiktokDirectPostAudited = Boolean(
    tiktokCreatorInfo.data?.length &&
    tiktokCreatorInfo.data.every((creator) => creator.directPostAudited),
  );
  const tiktokInteractionDisabled = useMemo(
    () => ({
      comment: Boolean(tiktokCreatorInfo.data?.some((creator) => creator.commentDisabled)),
      duet: Boolean(tiktokCreatorInfo.data?.some((creator) => creator.duetDisabled)),
      stitch: Boolean(tiktokCreatorInfo.data?.some((creator) => creator.stitchDisabled)),
    }),
    [tiktokCreatorInfo.data],
  );
  const tiktokMaxVideoDurationSec = useMemo(() => {
    const durations = (tiktokCreatorInfo.data || [])
      .map((creator) => creator.maxVideoPostDurationSec)
      .filter((duration) => duration > 0);
    return durations.length ? Math.min(...durations) : 0;
  }, [tiktokCreatorInfo.data]);
  useEffect(() => {
    if (
      tiktokPrivacy &&
      tiktokPrivacyOptions.length &&
      !tiktokPrivacyOptions.includes(tiktokPrivacy)
    ) {
      setTiktokPrivacy("");
    }
  }, [tiktokPrivacy, tiktokPrivacyOptions]);
  useEffect(() => {
    if (tiktokInteractionDisabled.comment) setTiktokAllowComment(false);
    if (tiktokInteractionDisabled.duet) setTiktokAllowDuet(false);
    if (tiktokInteractionDisabled.stitch) setTiktokAllowStitch(false);
  }, [tiktokInteractionDisabled]);
  useEffect(() => {
    if (tiktokPrivacy === "SELF_ONLY") setTiktokBrandedContent(false);
  }, [tiktokPrivacy]);
  const youtubeFormat = needsYouTubeTitle ? youtubeDetectedFormat(videoMeta) : null;
  const instagramReelCover =
    connectedProviders.includes("instagram") && hasVideo && media.length === 1;
  const catalogConnectionId =
    connectedProviders.filter((provider) => provider === "instagram").length === 1
      ? selectedConnections.find((connection) => connection.provider === "instagram")?.id || null
      : null;
  const activeInstagramCatalogAudio = useMemo(
    () => instagramCatalogAudioFor(media, catalogConnectionId ?? undefined, instagramCatalogAudio),
    [media, catalogConnectionId, instagramCatalogAudio],
  );
  const activeInstagramReelAudio = useMemo(
    () => (instagramReelCover ? instagramReelAudioFor(media, instagramReelAudio) : null),
    [instagramReelCover, media, instagramReelAudio],
  );
  const videoDurationMs =
    videoMeta && Number.isFinite(videoMeta.durationSeconds) && videoMeta.durationSeconds > 0
      ? Math.floor(videoMeta.durationSeconds * 1_000)
      : 0;
  useEffect(() => {
    let cancelled = false;
    if (!primaryVideo?.url) {
      setVideoMeta(null);
      return;
    }
    setVideoMeta(null);
    const el = document.createElement("video");
    el.preload = "metadata";
    el.muted = true;
    el.src = primaryVideo.url;
    const fallbackMeta = { durationSeconds: 61, width: 1920, height: 1080 };
    const apply = (meta: YouTubeVideoMeta) => {
      if (!cancelled) setVideoMeta(meta);
    };
    const onMeta = () => {
      const durationSeconds = el.duration;
      const width = el.videoWidth;
      const height = el.videoHeight;
      if (Number.isFinite(durationSeconds) && durationSeconds > 0 && width > 0 && height > 0) {
        apply({ durationSeconds, width, height });
      } else {
        apply(fallbackMeta);
      }
    };
    const onError = () => apply(fallbackMeta);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("error", onError);
    return () => {
      cancelled = true;
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("error", onError);
      el.removeAttribute("src");
      el.load();
    };
  }, [primaryVideo?.url]);
  const selectedRedditConnection = useMemo(
    () => selectedConnections.find((connection) => connection.provider === "reddit"),
    [selectedConnections],
  );
  const redditCommunities = useQuery({
    queryKey: ["reddit-communities", selectedRedditConnection?.id],
    queryFn: () => getRedditCommunities({ data: { connectionId: selectedRedditConnection!.id } }),
    enabled: Boolean(selectedRedditConnection?.id),
    staleTime: 15 * 60_000,
    retry: 1,
  });
  const providerSettings = useMemo(() => {
    const settings: SocialProviderSettings = {
      threads: { ...savedProviderSettings.threads },
      tiktok: {
        ...savedProviderSettings.tiktok,
        privacyLevel: tiktokPrivacy,
        disableComment: !tiktokAllowComment,
        disableDuet: !tiktokAllowDuet,
        disableStitch: !tiktokAllowStitch,
        commercialContent: tiktokCommercial,
        brandOrganicToggle: tiktokCommercial && tiktokOwnBrand,
        brandContentToggle: tiktokCommercial && tiktokBrandedContent,
        isAigc: tiktokAiGenerated,
        videoDurationSeconds: videoMeta?.durationSeconds || 0,
        maxVideoPostDurationSec: tiktokMaxVideoDurationSec,
        videoCoverTimestampMs: videoDurationMs
          ? clampTikTokCoverTimestampMs(tiktokCoverMs, videoDurationMs)
          : tiktokCoverMs,
      },
      youtube: {
        ...savedProviderSettings.youtube,
        ...youtubeOptions,
        ...(youtubePrivacy ? { youtubePrivacy } : { youtubePrivacy: undefined }),
        ...(youtubeFormat ? { youtubeFormat } : {}),
        ...(usesCaption ? { description: youtubeDescription } : {}),
        ...(hasVideo && youtubeThumbnail
          ? { thumbnail: pendingThumbnailMedia(youtubeThumbnail) }
          : {}),
      },
      instagram: {
        ...savedProviderSettings.instagram,
        trialReel: instagramReelCover && instagramTrialReel,
        isAiGenerated: instagramAiGenerated,
        reelAudio: activeInstagramReelAudio,
        catalogAudio: activeInstagramCatalogAudio,
        graduationStrategy: instagramGraduationStrategy,
        scheduledAutoDm:
          autoDmEnabled && instagramSelected
            ? {
                triggerType: autoDmTrigger,
                keyword: autoDmKeyword.trim(),
                excludedKeywords: autoDmExcludedKeywords
                  .split(",")
                  .map((keyword) => keyword.trim())
                  .filter(Boolean),
                matchType: autoDmMatchType,
                openingMessage: autoDmOpening.trim(),
                replyMessage: autoDmReply.trim(),
                confirmationButtonLabel: autoDmButton.trim(),
                publicReplyEnabled: autoDmPublicReply,
                publicReplyMessages: autoDmPublicReplies
                  .map((reply) => reply.trim())
                  .filter(Boolean),
                emailCaptureEnabled: autoDmEmail,
                emailPromptMessage: autoDmEmail ? autoDmEmailPrompt.trim() : null,
                followGateEnabled: autoDmFollow,
                followPromptMessage: autoDmFollowPrompt.trim(),
                followMaxRechecks: autoDmFollowChecks,
                followFailAction: autoDmFollowFail,
                replyButtonLabel: autoDmLinkLabel.trim() || null,
                replyButtonUrl: autoDmLinkUrl.trim() || null,
              }
            : null,
        ...(instagramReelCover && instagramCover
          ? { cover: pendingThumbnailMedia(instagramCover) }
          : {}),
      },
      reddit: {
        ...savedProviderSettings.reddit,
        community: redditCommunity,
        kind: redditKind,
        url: redditUrl,
      },
      twitter: {
        ...savedProviderSettings.twitter,
        xCommunity: null,
        threadReplies: null,
        kind: xPostKind,
        article: xPostKind === "article" ? xArticle : undefined,
        autoRepost: repostSettings(reposts.twitter),
        scheduledAutoDm: selectedConnections.some((connection) => connection.provider === "twitter")
          ? scheduledPostAutoDmSettings("twitter", postAutoDms.twitter)
          : null,
      },
      facebook: {
        ...savedProviderSettings.facebook,
        scheduledAutoDm: selectedConnections.some(
          (connection) => connection.provider === "facebook",
        )
          ? scheduledPostAutoDmSettings("facebook", postAutoDms.facebook)
          : null,
      },
      linkedin: {
        ...savedProviderSettings.linkedin,
        firstComment: null,
        autoRepost: repostSettings(reposts.linkedin),
      },
    };
    for (const provider of Object.keys(settings)) {
      delete settings[provider].bodyOverride;
      if (!sync) delete settings[provider].mentions;
    }
    for (const connection of selectedConnections) {
      const provider = connection.provider;
      settings[provider] = {
        ...settings[provider],

        ...(provider === "youtube" && youtubeTitleSynced
          ? { titleOverride: syncedYoutubeTitle.trim() }
          : platformTitles[provider] !== undefined
            ? { titleOverride: platformTitles[provider] }
            : {}),
      };
    }
    return settings;
  }, [
    postAutoDms,
    autoDmEnabled,
    autoDmTrigger,
    autoDmKeyword,
    autoDmExcludedKeywords,
    autoDmMatchType,
    autoDmOpening,
    autoDmReply,
    autoDmButton,
    autoDmPublicReply,
    autoDmPublicReplies,
    autoDmEmail,
    autoDmEmailPrompt,
    autoDmFollow,
    autoDmFollowPrompt,
    autoDmFollowChecks,
    autoDmFollowFail,
    autoDmLinkLabel,
    autoDmLinkUrl,
    reposts,
    hasVideo,
    activeInstagramCatalogAudio,
    activeInstagramReelAudio,
    instagramSelected,
    instagramCover,
    instagramGraduationStrategy,
    instagramReelCover,
    instagramTrialReel,
    instagramAiGenerated,
    redditCommunity,
    redditKind,
    redditUrl,
    xPostKind,
    xArticle,
    savedProviderSettings,
    selectedConnections,
    sync,
    body,
    bodyOverrides,
    platformTitles,
    syncedYoutubeTitle,
    youtubeTitleSynced,
    tiktokAiGenerated,
    tiktokAllowComment,
    tiktokAllowDuet,
    tiktokAllowStitch,
    tiktokBrandedContent,
    tiktokCommercial,
    tiktokCoverMs,
    tiktokMaxVideoDurationSec,
    tiktokOwnBrand,
    tiktokPrivacy,
    usesCaption,
    videoDurationMs,
    youtubeDescription,
    youtubeFormat,
    youtubePrivacy,
    youtubeOptions,
    youtubeThumbnail,
    videoMeta?.durationSeconds,
  ]);
  const postSettingsForTargets = useCallback(
    (
      uploadedYoutubeThumbnail: SchedulerMedia | null,
      uploadedInstagramCover: SchedulerMedia | null,
    ) =>
      Object.fromEntries(
        selectedConnections.map((connection) => {
          const provider = connection.provider;
          return [
            provider,
            {
              ...providerSettings[provider],
              ...(provider === "youtube" && uploadedYoutubeThumbnail
                ? { thumbnail: uploadedYoutubeThumbnail }
                : {}),
              ...(provider === "instagram" && uploadedInstagramCover
                ? { cover: uploadedInstagramCover }
                : {}),
            },
          ];
        }),
      ) as SocialProviderSettings,
    [selectedConnections, providerSettings],
  );
  const selectedProviderSettings = postSettingsForTargets(null, null);
  const connectionOverrides = useMemo(
    () =>
      Object.fromEntries(
        selectedConnections
          .filter(
            (connection) =>
              !sync ||
              connection.provider === "twitter" ||
              (connection.provider === "linkedin" && Boolean(firstComments[connection.id])),
          )
          .map((connection) => [
            connection.id,
            {
              ...(!sync
                ? {
                    bodyOverride: bodyOverrides[connection.id] ?? body,
                    mentions: accountMentions[connection.id] || [],
                  }
                : {}),
              ...(connection.provider === "linkedin" && firstComments[connection.id]
                ? { firstComment: firstComments[connection.id] || "" }
                : {}),
              ...(connection.provider === "twitter"
                ? {
                    xCommunity: xCommunities[connection.id] || null,
                    ...(xPostKind !== "article" && threadReplies[connection.id] != null
                      ? { threadReplies: threadReplies[connection.id] }
                      : {}),
                  }
                : {}),
            },
          ]),
      ),
    [
      sync,
      selectedConnections,
      bodyOverrides,
      accountMentions,
      body,
      xCommunities,
      threadReplies,
      firstComments,
      xPostKind,
    ],
  );
  const youtubeThumbnailMedia = pendingThumbnailMedia(youtubeThumbnail);
  const instagramCoverMedia = pendingThumbnailMedia(instagramCover);
  const hasPostContent = Boolean(
    body.trim() ||
    title.trim() ||
    media.length ||
    redditUrl.trim() ||
    selectedConnections.some(
      (connection) =>
        bodyOverrides[connection.id]?.trim() || platformTitles[connection.provider]?.trim(),
    ),
  );
  const composeFingerprint = schedulerComposeFingerprint({
    body,
    title,
    scheduledAt,
    selected,
    media,
    providerSettings: selectedProviderSettings,
    connectionOverrides,
  });
  useEffect(() => {
    if (!composeOpen) {
      initialComposeFingerprintRef.current = null;
      return;
    }
    initialComposeFingerprintRef.current ??= composeFingerprint;
    if (editingPostStatus === "draft") {
      autosavedFingerprintRef.current ??= composeFingerprint;
    }
  }, [composeFingerprint, composeOpen, editingPostStatus]);
  const composeDirty =
    initialComposeFingerprintRef.current !== null &&
    initialComposeFingerprintRef.current !== composeFingerprint;
  const requestComposeClose = () => {
    if (composeDirty) {
      setDiscardPromptOpen(true);
      return;
    }
    closeCompose();
  };
  const accountErrors = selectedConnections.flatMap((connection) => {
    const label = `${SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name} (${connection.displayName || connection.handle})`;
    const missingCommentAccess =
      connection.provider === "linkedin" &&
      firstComments[connection.id]?.trim() &&
      !connection.canFirstComment;
    const error = missingCommentAccess
      ? "Reconnect LinkedIn with comment access before scheduling a first comment."
      : !connection.canPublish
        ? connection.publishBlockReason || "Reconnect this account before posting."
        : validatePostForProviders(
            body,
            media,
            [connection.provider],
            title,
            {
              ...providerSettings,
              [connection.provider]: {
                ...providerSettings[connection.provider],
                ...connectionOverrides?.[connection.id],
              },
            },
            connection.xCapabilities,
            tiktokDirectPostAudited,
          )[connection.provider];
    return error
      ? [
          {
            connectionId: connection.id,
            provider: connection.provider,
            message: `${label}: ${error}`,
          },
        ]
      : [];
  });
  const providerErrors = Object.fromEntries(
    accountErrors.map((error) => [error.provider, error.message]),
  ) as Partial<Record<SocialProvider, string>>;
  const mediaCompatibility = schedulerMediaCompatibility(connectedProviders);
  const previewConnection = activeConnection || selectedConnections[0] || null;
  const editorUsesCaption = schedulerUsesCaption(activeProviders);
  const isXThread =
    activeProvider === "twitter" &&
    xPostKind === "post" &&
    activeConnection &&
    threadReplies[activeConnection.id] != null;
  const editorCaptionLimit = isXThread
    ? 280
    : schedulerCaptionLimit(activeProviders, selectedXConnection?.xCapabilities);
  const showPostTitle = activeProvider === "youtube" || activeProvider === "reddit" || isXArticle;

  const updateEditorBody = (value: string) => {
    const previous = activeProvider === "youtube" && usesCaption ? youtubeDescription : editorBody;
    if (activeConnection && !sync) {
      setAccountMentions((current) => ({
        ...current,
        [activeConnection.id]: remapSocialMentions(
          previous,
          value,
          validSocialMentions(previous, activeConnection.provider, current[activeConnection.id]),
        ),
      }));
    }
    if (activeProvider) {
      setSavedProviderSettings((current) => ({
        ...current,
        [activeProvider]: {
          ...current[activeProvider],
          mentions: remapSocialMentions(
            previous,
            value,
            validSocialMentions(previous, activeProvider, current[activeProvider]?.mentions),
          ),
        },
      }));
    }
    if (activeProvider === "youtube" && usesCaption) {
      setYoutubeDescription(value);
    } else if (!activeProvider) {
      setBody(value);
    } else if (sync) {
      setBody(value);
    } else {
      setBodyOverrides((current) => ({ ...current, [activeConnection!.id]: value }));
    }
  };

  const insertSelectedMention = (suggestion: SocialMentionSuggestion) => {
    if (!activeProvider || !mentionRange || suggestion.provider !== activeProvider) return;
    const youtubeCaption = activeProvider === "youtube" && usesCaption;
    const previous = youtubeCaption ? youtubeDescription : editorBody;
    if (previous.slice(mentionRange.start, mentionRange.end).trimEnd() !== `@${mentionRange.query}`)
      return;
    const inserted = insertSocialMention(previous, mentionRange, suggestion);
    setAccountMentions((current) => ({
      ...current,
      [activeConnection!.id]: [
        ...remapSocialMentions(
          previous,
          inserted.value,
          validSocialMentions(previous, activeProvider, current[activeConnection!.id]),
        ),
        inserted.mention,
      ],
    }));
    setSavedProviderSettings((current) => ({
      ...current,
      [activeProvider]: {
        ...current[activeProvider],
        mentions: [
          ...remapSocialMentions(
            previous,
            inserted.value,
            validSocialMentions(previous, activeProvider, current[activeProvider]?.mentions),
          ),
          inserted.mention,
        ],
      },
    }));
    if (youtubeCaption) {
      setYoutubeDescription(inserted.value);
    } else if (sync && selectedConnections.length > 1) {
      setBodyOverrides(
        Object.fromEntries(
          selectedConnections.map((connection) => [
            connection.id,
            connection.id === activeConnection?.id ? inserted.value : body,
          ]),
        ) as Partial<Record<SocialProvider, string>>,
      );
      setSync(false);
      toast.info("Sync turned off. Review @mentions on each platform.");
    } else if (sync) {
      setBody(inserted.value);
    } else {
      setBodyOverrides((current) => ({ ...current, [activeConnection!.id]: inserted.value }));
    }
    setMentionRange(null);
    requestAnimationFrame(() => {
      mentionTextareaRef.current?.focus();
      mentionTextareaRef.current?.setSelectionRange(inserted.cursor, inserted.cursor);
    });
  };

  const toggleSync = (enabled: boolean) => {
    if (enabled) {
      setAccountMentions({});
      setSavedProviderSettings((current) =>
        Object.fromEntries(
          Object.entries(current).map(([provider, settings]) => [
            provider,
            {
              ...settings,
              mentions: [],
            },
          ]),
        ),
      );
      const firstWrittenVersion = selectedConnections
        .map((connection) => bodyOverrides[connection.id])
        .find((value) => value?.trim());
      setBody(
        activeProvider === "youtube" && editorTitle.trim()
          ? editorTitle
          : editorBody.trim()
            ? editorBody
            : firstWrittenVersion || editorBody,
      );
      setBodyOverrides({});
      if (needsYouTubeTitle && instagramSelected && hasVideo) {
        const source =
          activeProvider === "instagram"
            ? instagramCover || youtubeThumbnail
            : youtubeThumbnail || instagramCover;
        if (source) {
          const copy = source.file
            ? { ...source, previewUrl: URL.createObjectURL(source.file) }
            : { ...source };
          replacePendingThumbnail(activeProvider === "instagram" ? "youtube" : "instagram", copy);
        }
      }
      if (hasVideo) {
        const timestamp =
          activeProvider === "instagram"
            ? instagramFrameMs
            : activeProvider === "tiktok"
              ? tiktokCoverMs
              : youtubeFrameMs;
        if (needsYouTubeTitle) setYoutubeFrameMs(timestamp);
        if (instagramSelected) setInstagramFrameMs(timestamp);
        if (tiktokSelected) setTiktokCoverMs(timestamp);
      }
    } else {
      setAccountMentions(
        Object.fromEntries(
          selectedConnections.map((connection) => [
            connection.id,
            validSocialMentions(
              body,
              connection.provider,
              savedProviderSettings[connection.provider]?.mentions,
            ),
          ]),
        ),
      );
      setBodyOverrides(
        Object.fromEntries(
          selectedConnections.map((connection) => [connection.id, body]),
        ) as Partial<Record<SocialProvider, string>>,
      );
      if (youtubeTitleSynced) {
        setPlatformTitles((current) => ({ ...current, youtube: syncedYoutubeTitle }));
      }
    }
    setSync(enabled);
  };

  const save = useMutation({
    mutationFn: ({
      publishNow,
      asDraft = false,
      scheduledAtOverride,
    }: {
      publishNow: boolean;
      asDraft?: boolean;
      scheduledAtOverride?: string;
    }) => {
      setSubmitError(null);
      const scheduledIso =
        scheduledAtOverride || zonedDateTimeInputToIso(scheduledAt, schedulerTimeZone);
      if (!publishNow && !asDraft && !scheduledIso) throw new Error("Choose a valid publish time.");
      return Promise.all([
        materializeThumbnail(youtubeThumbnail, "youtube"),
        materializeThumbnail(instagramCover, "instagram"),
      ]).then(([uploadedYoutubeThumbnail, uploadedInstagramCover]) =>
        saveSocialPost({
          data: {
            id: editingPostId || undefined,
            body,
            title,
            scheduledAt: publishNow || asDraft ? null : scheduledIso,
            timezone: schedulerTimeZone,
            connectionIds: selected,
            media,
            connectionOverrides,
            providerSettings: postSettingsForTargets(
              uploadedYoutubeThumbnail,
              uploadedInstagramCover,
            ),
            publishNow,
            asDraft,
          },
        }),
      );
    },
    onSuccess: (next, { asDraft, publishNow }) => {
      queryClient.setQueryData(["social-scheduler"], next);
      closeCompose();
      if (publishNow && next.queuedPostId) {
        setPublishingPostId(next.queuedPostId);
        toast.success("Added to publishing queue", {
          description: "Bento will update this post as soon as the platforms respond.",
        });
      } else {
        toast.success(
          asDraft ? "Draft saved" : composeWasOpenedForEdit ? "Post updated" : "Post scheduled",
        );
      }
    },
    onError: (error) => {
      const message =
        error instanceof Error ? error.message : "Could not save post. Please try again.";
      setSubmitError(message);
      toast.error(message);
    },
  });

  useEffect(() => {
    if (
      !composeOpen ||
      (editingPostStatus !== null && editingPostStatus !== "draft") ||
      !hasPostContent ||
      uploading ||
      save.isPending ||
      autosaveInFlightRef.current ||
      composeFingerprint === autosavedFingerprintRef.current ||
      composeFingerprint === failedAutosaveFingerprintRef.current
    )
      return;

    const fingerprint = composeFingerprint;
    const timer = window.setTimeout(() => {
      autosaveInFlightRef.current = true;
      setAutosaveStatus("saving");
      let persistedFingerprint = fingerprint;
      void Promise.all([
        materializeThumbnail(youtubeThumbnail, "youtube"),
        materializeThumbnail(instagramCover, "instagram"),
      ])
        .then(([uploadedYoutubeThumbnail, uploadedInstagramCover]) => {
          const draftProviderSettings = postSettingsForTargets(
            uploadedYoutubeThumbnail,
            uploadedInstagramCover,
          );
          persistedFingerprint = schedulerComposeFingerprint({
            body,
            title,
            scheduledAt,
            selected,
            media,
            providerSettings: draftProviderSettings,
            connectionOverrides,
          });
          return saveSocialPost({
            data: {
              id: editingPostId || undefined,
              body,
              title,
              scheduledAt: null,
              timezone: schedulerTimeZone,
              connectionIds: selected,
              media,
              providerSettings: draftProviderSettings,
              connectionOverrides,
              publishNow: false,
              asDraft: true,
            },
          });
        })
        .then((next) => {
          queryClient.setQueryData(["social-scheduler"], next);
          setEditingPostId(next.savedPostId);
          setEditingPostStatus("draft");
          autosavedFingerprintRef.current = persistedFingerprint;
          initialComposeFingerprintRef.current = persistedFingerprint;
          setAutosaveStatus("saved");
          setAutosaveError(null);
        })
        .catch((error) => {
          failedAutosaveFingerprintRef.current = fingerprint;
          setAutosaveStatus("error");
          const message =
            error instanceof Error ? error.message : "Could not save draft. Please try again.";
          setAutosaveError(`Draft not saved: ${message}`);
          toast.error(message);
        })
        .finally(() => {
          autosaveInFlightRef.current = false;
        });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    composeFingerprint,
    connectionOverrides,
    composeOpen,
    editingPostStatus,
    body,
    title,
    redditUrl,
    hasPostContent,
    scheduledAt,
    selected,
    media,
    postSettingsForTargets,
    youtubeThumbnail,
    instagramCover,
    editingPostId,
    schedulerTimeZone,
    materializeThumbnail,
    queryClient,
    uploading,
    save.isPending,
    autosaveStatus,
  ]);

  const publishingNow = save.isPending && save.variables?.publishNow === true;

  const scheduleAtNextSlot = () => {
    const postingSchedule = data?.postingSchedule;
    if (!postingSchedule?.slots.length) {
      setPostingSettingsOpen(true);
      toast.error("Add a posting time first.");
      return;
    }
    const occupied = (data?.posts || [])
      .filter((post: SchedulerPost) => post.status === "scheduled" && post.scheduledAt)
      .map((post: SchedulerPost) => post.scheduledAt!);
    const offset = postingSchedule.naturalOffset ? Math.floor(Math.random() * 9) - 4 : 0;
    const nextSlot = nextPostingSlot(
      postingSchedule.slots,
      postingSchedule.timezone,
      new Date(),
      occupied,
      offset,
    );
    if (!nextSlot) {
      toast.error("No open posting slot was found.");
      return;
    }
    save.mutate({ publishNow: false, scheduledAtOverride: nextSlot });
  };

  useEffect(() => {
    if (!publishingPostId) return;
    const post = data?.posts.find((item: SchedulerPost) => item.id === publishingPostId);
    if (!post) return;
    if (post.status === "published") {
      toast.success("Post published");
      setPublishingPostId(null);
    } else if (["failed", "partially_failed"].includes(post.status)) {
      toast.error(post.status === "failed" ? "Post could not be published" : "Some posts failed");
      setPublishingPostId(null);
    }
  }, [data?.posts, publishingPostId]);

  const saveSchedule = useMutation({
    mutationFn: (schedule: PostingSchedule) => savePostingSchedule({ data: schedule }),
    onSuccess: (next) => {
      queryClient.setQueryData(["social-scheduler"], next);
      setPostingSettingsOpen(false);
      toast.success("Posting times saved");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not save posting times"),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => cancelSocialPost({ data: { id } }),
    onSuccess: (next) => queryClient.setQueryData(["social-scheduler"], next),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not cancel post"),
  });
  const deletePost = useMutation({
    mutationFn: (post: SchedulerPost) => deleteSocialPost({ data: { id: post.id } }),
    onSuccess: (next) => {
      queryClient.setQueryData(["social-scheduler"], next);
      setPostPendingDelete(null);
      toast.success("Post deleted");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not delete post"),
  });
  const duplicate = useMutation({
    mutationFn: (id: string) => duplicateSocialPost({ data: { id } }),
    onSuccess: (next) => {
      queryClient.setQueryData(["social-scheduler"], next);
      toast.success("Post duplicated");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not duplicate post"),
  });
  const retryPost = useMutation({
    mutationFn: (id: string) => retryFailedSocialPost({ data: { id } }),
    onSuccess: (next) => {
      queryClient.setQueryData(["social-scheduler"], next);
      toast.success("Failed destinations added to the publishing queue");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not retry post"),
  });
  const movingPostIds = useRef(new Set<string>());
  const movePost = useMutation({
    mutationKey: ["social-scheduler", "move"],
    mutationFn: ({ id, scheduledAt }: SchedulerPostMove) =>
      scheduledAt
        ? rescheduleSocialPost({ data: { id, scheduledAt, timezone: schedulerTimeZone } })
        : moveSocialPostToDraft({ data: { id } }),
    onMutate: async ({ id, scheduledAt }) => {
      await queryClient.cancelQueries({ queryKey: ["social-scheduler"] });
      const previousPost = queryClient
        .getQueryData<SchedulerWebMcpState>(["social-scheduler"])
        ?.posts.find((post: SchedulerPost) => post.id === id);
      queryClient.setQueryData<SchedulerWebMcpState>(["social-scheduler"], (current) =>
        current
          ? {
              ...current,
              posts: current.posts.map((post: SchedulerPost) =>
                post.id === id
                  ? {
                      ...post,
                      status: scheduledAt ? "scheduled" : "draft",
                      scheduledAt,
                      timezone: scheduledAt ? schedulerTimeZone : post.timezone,
                    }
                  : post,
              ),
            }
          : current,
      );
      return { previousPost };
    },
    onSuccess: (next, { id, scheduledAt }) => {
      const savedPost = next.posts.find((post: SchedulerPost) => post.id === id);
      if (savedPost) {
        queryClient.setQueryData<SchedulerWebMcpState>(["social-scheduler"], (current) =>
          current
            ? {
                ...current,
                posts: current.posts.map((post: SchedulerPost) =>
                  post.id === id ? savedPost : post,
                ),
              }
            : next,
        );
      }
      toast.success(scheduledAt ? "Post rescheduled" : "Post moved to drafts");
    },
    onError: (error, { id, scheduledAt }, context) => {
      if (context?.previousPost) {
        queryClient.setQueryData<SchedulerWebMcpState>(["social-scheduler"], (current) =>
          current
            ? {
                ...current,
                posts: current.posts.map((post: SchedulerPost) =>
                  post.id === id ? context.previousPost : post,
                ),
              }
            : current,
        );
      }
      toast.error(
        error instanceof Error
          ? error.message
          : scheduledAt
            ? "Could not reschedule post"
            : "Could not move post to drafts",
      );
    },
    onSettled: (_next, _error, { id }) => {
      movingPostIds.current.delete(id);
      if (queryClient.isMutating({ mutationKey: ["social-scheduler", "move"] }) === 1) {
        void queryClient.invalidateQueries({ queryKey: ["social-scheduler"] });
      }
    },
  });

  const handleDraftDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    draftDragDepth.current = 0;
    setDraftDropActive(false);
    if (data?.locked) return;
    const postId = event.dataTransfer.getData(CALENDAR_POST_DRAG_MIME);
    const post = data?.posts.find((item: SchedulerPost) => item.id === postId);
    if (
      !post ||
      movingPostIds.current.has(post.id) ||
      !["scheduled", "failed", "partially_failed"].includes(post.status)
    )
      return;
    movingPostIds.current.add(post.id);
    movePost.mutate({ id: post.id, scheduledAt: null });
  };

  async function uploadFiles(files: readonly File[]) {
    setUploadError(null);
    if (mediaCompatibility.disabled) {
      const message = mediaCompatibility.summary;
      setUploadError(message);
      toast.error(message);
      return;
    }
    if (media.length >= mediaCompatibility.maxMedia) {
      const message = mediaCompatibility.summary;
      setUploadError(message);
      toast.error(message);
      return;
    }
    if (!files.length) {
      const message = "No file was selected.";
      setUploadError(message);
      toast.error(message);
      return;
    }
    const selection = prepareSchedulerMediaFiles(
      files,
      media.length,
      mediaCompatibility.maxMedia,
      mediaCompatibility.allowedKinds,
      mediaCompatibility.allowedMimeTypes,
    );
    if (selection.overflowCount || selection.rejectedCount) {
      const message = `No files added. ${mediaCompatibility.summary}`;
      setUploadError(message);
      toast.error(message);
      return;
    }
    if (!selection.accepted.length) {
      const message =
        media.length >= mediaCompatibility.maxMedia
          ? mediaCompatibility.summary
          : `Choose a supported ${mediaCompatibility.allowedKinds.join(" or ")} file.`;
      setUploadError(message);
      toast.error(message);
      return;
    }

    const plan = (data as { plan?: "free" | "store" | "creator" } | undefined)?.plan || "creator";
    for (const file of selection.accepted) {
      const kind =
        file.type.startsWith("video/") || schedulerMediaKindForFile(file) === "video"
          ? "video"
          : schedulerMediaKindForFile(file) === "file"
            ? "file"
            : "image";
      const maxMb = uploadLimitMb(kind, plan);
      if (kind === "file" && file.size > maxMb * 1024 * 1024) {
        const message = `Files are limited to ${maxMb} MB on your plan.`;
        setUploadError(message);
        toast.error(message);
        return;
      }
      if (kind === "video" && file.size > VIDEO_OPTIMIZATION_SOURCE_MAX_BYTES) {
        const message = "Choose a video up to 1 GB. Bento will optimize it to your upload limit.";
        setUploadError(message);
        toast.error(message);
        return;
      }
      if (file.size <= 0) {
        const message = "That file looks empty. Pick another video and try again.";
        setUploadError(message);
        toast.error(message);
        return;
      }
    }

    setUploading(true);
    const controller = new AbortController();
    mediaUploadController.current = controller;
    try {
      // Prepare one file at a time so a carousel cannot run several encoders
      // simultaneously on a phone. Attach the batch only when every file succeeds.
      const results: PromiseSettledResult<Awaited<ReturnType<typeof uploadFileResult>>>[] = [];
      for (const file of selection.accepted) {
        controller.signal.throwIfAborted();
        const next = await Promise.allSettled([
          (async () => {
            if (file.type.startsWith("video/") || schedulerMediaKindForFile(file) === "video") {
              const prepared = await prepareSchedulerVideoUpload(file, {
                maxBytes: schedulerVideoByteLimit(
                  connectedProviders,
                  uploadLimitMb("video", plan) * 1024 ** 2,
                ),
                providers: connectedProviders,
                signal: controller.signal,
                onProgress: ({ stage, fraction }) =>
                  setMediaProgress({
                    label: {
                      checking: "Checking video",
                      repackaging: "Optimizing without quality loss",
                      compressing: "Preparing a high-quality video",
                      verifying: "Checking the full video",
                    }[stage],
                    name: file.name,
                    fraction: fraction * 0.65,
                  }),
              });
              setMediaProgress({ label: "Uploading video", name: file.name, fraction: 0.65 });
              return uploadFileResult(prepared, "video", {
                optimize: false,
                signal: controller.signal,
                onProgress: (fraction) =>
                  setMediaProgress({
                    label: "Uploading video",
                    name: file.name,
                    fraction: 0.65 + fraction * 0.35,
                  }),
              });
            }
            if (
              file.type === "application/pdf" ||
              file.type === "application/msword" ||
              file.type.includes("wordprocessingml") ||
              file.type.includes("presentationml") ||
              file.type === "application/vnd.ms-powerpoint" ||
              schedulerMediaKindForFile(file) === "file"
            ) {
              setMediaProgress({ label: "Uploading file", name: file.name, fraction: 0.5 });
              return uploadFileResult(file, "file", { optimize: false, signal: controller.signal });
            }
            setMediaProgress({ label: "Preparing image", name: file.name, fraction: 0.1 });
            const prepared = await prepareSchedulerImageUpload(file, {
              maxBytes: Math.min(
                uploadLimitMb("image", plan) * 1024 * 1024,
                schedulerImageByteLimit(connectedProviders),
              ),
            });
            if (prepared.size > uploadLimitMb("image", plan) * 1024 * 1024)
              throw new Error(
                `Images must fit your plan's ${uploadLimitMb("image", plan)} MB limit after optimization.`,
              );
            setMediaProgress({ label: "Uploading image", name: file.name, fraction: 0.65 });
            return uploadFileResult(prepared, "image", {
              optimize: false,
              signal: controller.signal,
            });
          })(),
        ]);
        results.push(...next);
      }
      controller.signal.throwIfAborted();
      const uploaded = results
        .filter(
          (
            result,
          ): result is PromiseFulfilledResult<Awaited<ReturnType<typeof uploadFileResult>>> =>
            result.status === "fulfilled",
        )
        .map((result) => result.value)
        .filter((item) => Boolean(item.publicUrl));
      const failures = results.flatMap((result) =>
        result.status === "rejected"
          ? [result.reason instanceof Error ? result.reason.message : "Upload failed"]
          : [],
      );
      const failedCount = failures.length + (results.length - uploaded.length - failures.length);
      if (failedCount) {
        throw new Error(
          `No files added. ${failures[0] || "Upload failed. Please retry the batch."}`,
        );
      }
      setMedia((current) => [
        ...current,
        ...uploaded.map((item) => ({ ...item, url: item.publicUrl || "" })),
      ]);
      if (uploaded.length) {
        setUploadError(null);
        toast.success(
          `${uploaded.length} file${uploaded.length === 1 ? "" : "s"} added to this post.`,
        );
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : "Upload failed";
      setUploadError(message);
      toast.error(message);
    } finally {
      if (mediaUploadController.current === controller) mediaUploadController.current = null;
      setMediaProgress(null);
      setUploading(false);
    }
  }

  async function uploadArticleImage(file: File): Promise<SchedulerMedia | null> {
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size <= 0 ||
      file.size > SOCIAL_IMAGE_OPTIMIZATION_MAX_BYTES
    ) {
      toast.error("Choose a JPEG, PNG, or WebP image up to 20 MB. Bento will optimize it for X.");
      return null;
    }
    setUploading(true);
    try {
      const prepared = await prepareSchedulerImageUpload(file, { maxBytes: 5 * 1024 * 1024 });
      const uploaded = await uploadFileResult(prepared, "image", { optimize: false });
      if (!uploaded.publicUrl) throw new Error("Image upload failed.");
      return { ...uploaded, url: uploaded.publicUrl };
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Image upload failed.");
      return null;
    } finally {
      setUploading(false);
    }
  }

  function updateArticle(value: XArticleDocument) {
    setXArticle(value);
    const articleBody = xArticlePlainText(value);
    if (sync) setBody(articleBody);
    else if (activeConnection)
      setBodyOverrides((current) => ({ ...current, [activeConnection.id]: articleBody }));
  }

  function openMediaPicker() {
    if (uploading) return;
    if (mediaCompatibility.disabled) {
      toast.error(mediaCompatibility.summary);
      return;
    }
    if (media.length >= mediaCompatibility.maxMedia) {
      toast.error(mediaCompatibility.summary);
      return;
    }
    setMediaPickerOpen(true);
  }

  function handleComposePaste(event: ReactClipboardEvent<HTMLDivElement>) {
    const itemFiles = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    const files = (itemFiles.length ? itemFiles : Array.from(event.clipboardData.files)).filter(
      (file) => {
        const kind = schedulerMediaKindForFile(file);
        return kind === "image" || kind === "video";
      },
    );
    if (!files.length) return;

    event.preventDefault();
    if (uploading) {
      toast.error("Wait for the current upload to finish before pasting more media.");
      return;
    }
    void uploadFiles(files);
  }

  async function prepareCoverImage(file: File | undefined, target: "youtube" | "instagram") {
    if (!file) return;
    if (schedulerMediaKindForFile(file) !== "image") {
      const message = "Choose a JPEG, PNG, or WebP image for the cover.";
      toast.error(message);
      return;
    }
    const plan = (data as { plan?: "free" | "store" | "creator" } | undefined)?.plan || "creator";
    const maxMb = uploadLimitMb("image", plan);
    setUploading(true);
    try {
      const prepared = await prepareSchedulerImageUpload(file, {
        maxBytes: Math.min(
          maxMb * 1024 * 1024,
          target === "youtube" || (sync && needsYouTubeTitle && instagramSelected)
            ? YOUTUBE_THUMBNAIL_MAX_BYTES
            : 8 * 1024 * 1024,
        ),
      });
      if (
        (target === "youtube" || (sync && needsYouTubeTitle && instagramSelected)) &&
        prepared.size > YOUTUBE_THUMBNAIL_MAX_BYTES
      ) {
        toast.error("YouTube thumbnails must be 2 MB or smaller.");
        return;
      }
      replacePendingThumbnail(target, {
        previewUrl: URL.createObjectURL(prepared),
        file: prepared,
        uploaded: null,
      });
      if (sync && needsYouTubeTitle && instagramSelected)
        replacePendingThumbnail(target === "youtube" ? "instagram" : "youtube", {
          previewUrl: URL.createObjectURL(prepared),
          file: prepared,
          uploaded: null,
        });
      toast.success("Thumbnail ready");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not prepare the cover");
    } finally {
      setUploading(false);
    }
  }

  async function selectVideoFrame(
    video: HTMLVideoElement,
    timestampMs: number,
    target: "youtube" | "instagram",
  ) {
    const sequence = ++coverCaptureSequence.current;
    setUploading(true);
    try {
      const file = await captureVideoFrame(video, timestampMs);
      if (sequence !== coverCaptureSequence.current) return;
      if (
        (target === "youtube" || (sync && needsYouTubeTitle && instagramSelected)) &&
        file.size > YOUTUBE_THUMBNAIL_MAX_BYTES
      ) {
        toast.error("YouTube thumbnails must be 2 MB or smaller. Choose another frame.");
        return;
      }
      replacePendingThumbnail(target, {
        previewUrl: URL.createObjectURL(file),
        file,
        uploaded: null,
      });
      if (sync && needsYouTubeTitle && instagramSelected)
        replacePendingThumbnail(target === "youtube" ? "instagram" : "youtube", {
          previewUrl: URL.createObjectURL(file),
          file,
          uploaded: null,
        });
    } catch (error) {
      if (sequence === coverCaptureSequence.current)
        toast.error(error instanceof Error ? error.message : "Could not capture this video frame");
    } finally {
      if (sequence === coverCaptureSequence.current) setUploading(false);
    }
  }

  function changeCoverFrame(target: "youtube" | "instagram" | "tiktok", timestampMs: number) {
    if (target === "youtube" || (sync && needsYouTubeTitle)) setYoutubeFrameMs(timestampMs);
    if (target === "instagram" || (sync && instagramSelected)) setInstagramFrameMs(timestampMs);
    if (target === "tiktok" || (sync && tiktokSelected)) setTiktokCoverMs(timestampMs);
  }

  function removeCover(target: "youtube" | "instagram") {
    replacePendingThumbnail(target, null);
    if (sync && needsYouTubeTitle && instagramSelected)
      replacePendingThumbnail(target === "youtube" ? "instagram" : "youtube", null);
  }

  const postingBlockers: { message: string; connectionId?: string }[] = [...accountErrors];
  if (!selected.length)
    postingBlockers.push({ message: "Select at least one account to post to." });
  if (selected.some((id) => !selectedConnections.some((connection) => connection.id === id)))
    postingBlockers.push({
      message:
        "A saved destination is no longer connected. Reconnect it or clear the selection and choose another account.",
    });
  if (!hasPostContent)
    postingBlockers.push({ message: "Add post text or media before publishing." });
  if (uploading) postingBlockers.push({ message: "Wait for the media upload to finish." });
  if (uploadError)
    postingBlockers.push({ message: "Resolve or dismiss the media upload error below." });
  if (instagramSelected && autoDmEnabled) {
    const result = scheduledInstagramAutoDmSchema.safeParse(
      providerSettings.instagram.scheduledAutoDm,
    );
    if (!result.success) {
      const labels: Record<string, string> = {
        openingMessage: "Opening message",
        replyMessage: "DM reply",
        keyword: "Comment keyword",
        replyButtonUrl: "Destination URL",
        replyButtonLabel: "Link button text",
        confirmationButtonLabel: "Confirmation button",
        publicReplyMessages: "Public replies",
        excludedKeywords: "Excluded keywords",
        emailPromptMessage: "Email prompt",
        followPromptMessage: "Follow prompt",
      };
      for (const issue of result.error.issues)
        postingBlockers.push({
          message: `Instagram Auto DM · ${labels[String(issue.path[0])] || "Settings"}: ${issue.message}`,
          connectionId: selectedConnections.find((c) => c.provider === "instagram")?.id,
        });
    }
  }
  for (const provider of ["twitter", "facebook"] as const) {
    const connections = selectedConnections.filter(
      (connection) => connection.provider === provider,
    );
    if (!connections.length || !postAutoDms[provider].enabled) continue;
    const result = scheduledPostAutoDmSchemas[provider].safeParse(
      providerSettings[provider]?.scheduledAutoDm,
    );
    if (!result.success)
      for (const issue of result.error.issues)
        postingBlockers.push({
          message: `${SOCIAL_PROVIDER_DEFINITIONS[provider].name} Auto DM: ${issue.message}`,
          connectionId: connections[0].id,
        });
    for (const connection of connections)
      if (connection.autoDmBlockReason)
        postingBlockers.push({
          message: `${SOCIAL_PROVIDER_DEFINITIONS[provider].name} Auto DM: ${connection.autoDmBlockReason}`,
          connectionId: connection.id,
        });
    if (provider === "twitter" && xPostKind === "article")
      postingBlockers.push({
        message: "X Auto DM: switch from Article to Post to attach an automation.",
        connectionId: connections[0].id,
      });
  }
  for (const provider of ["twitter", "linkedin"] as const) {
    const connection = selectedConnections.find((c) => c.provider === provider);
    if (
      connection &&
      reposts[provider].enabled &&
      !autoRepostSchema.safeParse(repostSettings(reposts[provider])).success
    )
      postingBlockers.push({
        message: `${SOCIAL_PROVIDER_DEFINITIONS[provider].name} auto-repost: choose 1–168 hours, and remove the repost later than that (up to 336 hours).`,
        connectionId: connection.id,
      });
  }
  if (save.isPending) postingBlockers.push({ message: "Your post is being saved. Please wait." });
  if (autosaveStatus === "saving") postingBlockers.push({ message: "Saving your latest changes…" });
  if (primaryVideo && !videoMeta && (needsYouTubeTitle || tiktokSelected))
    postingBlockers.push({
      message:
        "Reading the video details. If this does not finish, remove the video and upload it again.",
    });
  if (tiktokSelected && (!tiktokCreatorInfo.isSuccess || !tiktokPrivacyOptions.length))
    postingBlockers.push({
      message: tiktokCreatorInfo.isError
        ? "TikTok account settings could not be loaded. Reconnect TikTok or remove it from this post."
        : "Waiting for TikTok to provide your posting permissions and visibility options.",
    });
  const scheduleIso = zonedDateTimeInputToIso(scheduledAt, schedulerTimeZone);
  const scheduleError =
    !scheduleIso || new Date(scheduleIso).getTime() < Date.now() + 60_000
      ? "To schedule, choose a time at least one minute in the future. You can still publish now."
      : null;
  const schedulingBlockers = scheduleError
    ? [...postingBlockers, { message: scheduleError }]
    : postingBlockers;
  const canSaveDraft =
    !uploading &&
    hasPostContent &&
    (editingPostStatus === null || editingPostStatus === "draft" || selected.length > 0) &&
    !save.isPending &&
    autosaveStatus !== "saving";

  const sortedPosts = useMemo(
    () =>
      ((data?.posts || []) as SchedulerPost[])
        .filter((post) =>
          ["draft", "scheduled", "publishing", "published", "partially_failed", "failed"].includes(
            post.status,
          ),
        )
        .sort(
          (left, right) =>
            new Date(right.scheduledAt || right.createdAt).getTime() -
            new Date(left.scheduledAt || left.createdAt).getTime(),
        ),
    [data?.posts],
  );
  const draftPosts = sortedPosts.filter((post) => post.status === "draft");
  const publishedPosts = sortedPosts.filter(
    (post) => post.status === "published" || post.status === "partially_failed",
  );
  const otherPosts = sortedPosts.filter(
    (post) =>
      post.status !== "draft" && post.status !== "published" && post.status !== "partially_failed",
  );

  return (
    <main className={`relative overflow-x-clip ${micro.shell}`}>
      <AppHeader
        title="Social scheduler"
        actions={
          <button
            type="button"
            onClick={openNewPost}
            disabled={isLoading || isError || !!data?.locked}
            aria-label="Create new post"
            className={`${micro.btnPrimaryCompact} disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0`}
          >
            <Plus className="size-4" />
            <span className="hidden sm:inline">Create new post</span>
          </button>
        }
      />

      <div className={micro.main}>
        <MicroAppTabMotion tabKey="scheduler" className="mt-0">
          {isLoading ? (
            <div className="flex min-h-[50vh] items-center justify-center">
              <LoaderCircle className="size-8 animate-spin text-primary" />
            </div>
          ) : isError ? (
            <MicroAppPanel>
              <p className="text-sm text-rose-600">
                The scheduler could not load. Please refresh and try again.
              </p>
            </MicroAppPanel>
          ) : (
            <div className="space-y-6">
              {data?.locked && (
                <MicroAppPanel className="text-center">
                  <div className={`mx-auto size-14 ${micro.iconWell}`}>
                    <CalendarClock className="size-6" />
                  </div>
                  <h2 className="mt-5 font-ui-display text-3xl">Plan every channel together</h2>
                  <p className={`mx-auto mt-2 max-w-lg ${micro.muted}`}>
                    The post scheduler is included with Creator. Your existing posts remain below,
                    but creating or editing posts requires Creator.
                  </p>
                  <div className="mt-6 flex justify-center">
                    <UpgradeDialog feature="postScheduler" />
                  </div>
                </MicroAppPanel>
              )}

              <SchedulerCalendarView
                posts={(data?.posts || []) as SchedulerPost[]}
                connections={(data?.connections || []) as SchedulerConnection[]}
                postingSchedule={data?.postingSchedule}
                canCreate={!data?.locked}
                canReschedule={!data?.locked}
                onCreateForDate={openComposeForDate}
                onEditPost={openPostForEdit}
                onDuplicatePost={(post) => duplicate.mutate(post.id)}
                onRetryPost={(post) => retryPost.mutate(post.id)}
                onDeletePost={setPostPendingDelete}
                onOpenPostingSettings={() => setPostingSettingsOpen(true)}
                onReschedule={(id, nextScheduledAt) => {
                  if (movingPostIds.current.has(id)) return;
                  movingPostIds.current.add(id);
                  movePost.mutate({ id, scheduledAt: nextScheduledAt });
                }}
                onAvatarError={repairAvatar}
              />

              <div role="group" aria-label="Post lists" className="flex flex-wrap gap-2">
                {(["drafts", "published"] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    aria-pressed={postListView === view}
                    aria-label={
                      view === "drafts"
                        ? `Drafts (${draftPosts.length})`
                        : `Published (${publishedPosts.length})`
                    }
                    onClick={() => setPostListView(view)}
                    className={`inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3478f6] focus-visible:ring-offset-2 ${
                      postListView === view
                        ? "bg-[#17213a] text-white"
                        : "border border-[#dce4ef] bg-white text-[#31577f] hover:bg-[#eef2f8]"
                    }`}
                  >
                    {view === "drafts" ? "Drafts" : "Published"}
                    <span className="text-xs tabular-nums opacity-75">
                      {view === "drafts" ? draftPosts.length : publishedPosts.length}
                    </span>
                  </button>
                ))}
              </div>

              {postListView === "drafts" && (
                <div
                  role="region"
                  aria-label="Drafts drop area"
                  className={`rounded-[24px] transition-shadow ${draftDropActive ? "ring-2 ring-[#31577f]/60 ring-offset-2" : ""}`}
                  onDragEnter={(event) => {
                    if (data?.locked || !event.dataTransfer.types.includes(CALENDAR_POST_DRAG_MIME))
                      return;
                    draftDragDepth.current += 1;
                    setDraftDropActive(true);
                  }}
                  onDragOver={(event) => {
                    if (data?.locked || !event.dataTransfer.types.includes(CALENDAR_POST_DRAG_MIME))
                      return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                  }}
                  onDragLeave={() => {
                    draftDragDepth.current = Math.max(0, draftDragDepth.current - 1);
                    if (draftDragDepth.current === 0) setDraftDropActive(false);
                  }}
                  onDrop={handleDraftDrop}
                >
                  <MicroAppPanel>
                    <div className="flex min-w-0 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className={micro.eyebrow}>Saved</p>
                        <h2 className="mt-1 font-ui-display text-xl sm:text-2xl">Drafts</h2>
                      </div>
                      <span
                        className={`${micro.soft} px-3 py-1.5 text-xs font-semibold tabular-nums`}
                      >
                        {draftPosts.length}
                      </span>
                    </div>
                    {draftPosts.length > 0 && !data?.locked && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Drag a draft onto a calendar slot to schedule it.
                      </p>
                    )}
                    {!data?.locked && (
                      <p className="mt-4 rounded-xl border border-dashed border-[#31577f]/30 bg-muted/40 px-4 py-3 text-center text-xs font-medium text-[#31577f]">
                        Drop a calendar post here to move it to Drafts
                      </p>
                    )}
                    <div className="mt-5 space-y-3">
                      {draftPosts.length ? (
                        draftPosts.map((post) => (
                          <PostRow
                            key={post.id}
                            post={post}
                            timeZone={schedulerTimeZone}
                            canEdit={!data?.locked}
                            canDrag={!data?.locked}
                            onEdit={() => openPostForEdit(post)}
                            onCancel={() => cancel.mutate(post.id)}
                            onDuplicate={() => duplicate.mutate(post.id)}
                            onRetry={() => retryPost.mutate(post.id)}
                            retryPending={retryPost.isPending && retryPost.variables === post.id}
                            onDelete={() => setPostPendingDelete(post)}
                          />
                        ))
                      ) : (
                        <div className={`${micro.empty} py-8 text-sm text-muted-foreground`}>
                          Saved drafts will appear here.
                        </div>
                      )}
                    </div>
                  </MicroAppPanel>
                </div>
              )}

              {postListView === "published" && (
                <div role="region" aria-label="Published posts">
                  {!data?.locked && (
                    <Suspense fallback={null}>
                      <PublishedMetaPosts />
                    </Suspense>
                  )}
                  <MicroAppPanel>
                    <div className="flex min-w-0 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className={micro.eyebrow}>Posts</p>
                        <h2 className="mt-1 font-ui-display text-xl sm:text-2xl">Published</h2>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void queryClient.invalidateQueries({ queryKey: ["social-scheduler"] })
                        }
                        className={`${micro.btnSoft} size-10 px-0`}
                        aria-label="Refresh posts"
                      >
                        <RefreshCw className="size-4" />
                      </button>
                    </div>
                    <div className="mt-5 space-y-3">
                      {publishedPosts.length ? (
                        publishedPosts.map((post) => (
                          <PostRow
                            key={post.id}
                            post={post}
                            timeZone={schedulerTimeZone}
                            canEdit={!data?.locked}
                            onEdit={() => openPostForEdit(post)}
                            onCancel={() => cancel.mutate(post.id)}
                            onDuplicate={() => duplicate.mutate(post.id)}
                            onRetry={() => retryPost.mutate(post.id)}
                            retryPending={retryPost.isPending && retryPost.variables === post.id}
                            onDelete={() => setPostPendingDelete(post)}
                          />
                        ))
                      ) : (
                        <div className={`${micro.empty} py-8 text-sm text-muted-foreground`}>
                          Published posts will appear here.
                        </div>
                      )}
                    </div>
                    {otherPosts.length > 0 && (
                      <section
                        className="mt-8 border-t border-[#e7ecf3] pt-6"
                        aria-label="Scheduled and needs attention"
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <h3 className="font-ui-display text-lg">
                            Scheduled &amp; needs attention
                          </h3>
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {otherPosts.length}
                          </span>
                        </div>
                        <div className="mt-4 space-y-3">
                          {otherPosts.map((post) => (
                            <PostRow
                              key={post.id}
                              post={post}
                              timeZone={schedulerTimeZone}
                              canEdit={!data?.locked}
                              onEdit={() => openPostForEdit(post)}
                              onCancel={() => cancel.mutate(post.id)}
                              onDuplicate={() => duplicate.mutate(post.id)}
                              onRetry={() => retryPost.mutate(post.id)}
                              retryPending={retryPost.isPending && retryPost.variables === post.id}
                              onDelete={() => setPostPendingDelete(post)}
                            />
                          ))}
                        </div>
                      </section>
                    )}
                  </MicroAppPanel>
                </div>
              )}

              <Dialog
                open={Boolean(viewingPostId)}
                onOpenChange={(open) => !open && setViewingPostId(null)}
              >
                <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
                  <DialogTitle>Published post</DialogTitle>
                  <DialogDescription>
                    Published content and available stats for each destination.
                  </DialogDescription>
                  {(() => {
                    const post = data?.posts.find(
                      (item: SchedulerPost) => item.id === viewingPostId,
                    );
                    if (!post) return null;
                    return (
                      <PublishedPostDetails
                        post={post}
                        timeZone={schedulerTimeZone}
                        canReuse={!data?.locked}
                        onReuse={() => void openPostForEdit(post, true)}
                      />
                    );
                  })()}
                </DialogContent>
              </Dialog>
              <Dialog
                open={composeOpen}
                onOpenChange={(open) => {
                  if (open) setComposeOpen(true);
                  else requestComposeClose();
                }}
              >
                <DialogContent
                  ref={composeDialogRef}
                  overlayClassName="bg-[#17213a]/35 backdrop-blur-[6px]"
                  onPaste={handleComposePaste}
                  className="h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-6xl gap-0 overflow-hidden rounded-[24px] border-white/80 bg-[#f7f8fc] p-0 shadow-[0_42px_130px_-45px_rgba(23,33,58,.7)] data-[state=closed]:slide-out-to-bottom-2 data-[state=open]:slide-in-from-bottom-2 sm:h-[min(90dvh,840px)] sm:w-[90vw] sm:rounded-[32px] [&>button]:z-40"
                >
                  <div className="flex h-full min-h-0 flex-col overflow-hidden">
                    <div className="shrink-0 border-b border-border/70 px-5 py-3 pr-14 sm:px-7">
                      <DialogTitle className="font-ui-display text-2xl sm:text-3xl">
                        {composeWasOpenedForEdit ? "Edit post" : "Create a post"}
                      </DialogTitle>
                      <DraftReviewNotice
                        notes={
                          data?.posts.find((post: SchedulerPost) => post.id === editingPostId)
                            ?.reviewNotes || []
                        }
                      />
                    </div>

                    <div className="shrink-0 px-4 pt-3 sm:px-5">
                      <div className="flex min-w-0 items-center gap-3 pb-3">
                        <span className="shrink-0 text-xs font-semibold text-muted-foreground">
                          Posting to
                        </span>
                        <div
                          className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap p-1"
                          aria-label="Publishing platforms"
                        >
                          {(data?.connections || []).map((connection: SchedulerConnection) => (
                            <AccountChip
                              key={connection.id}
                              connection={connection}
                              selected={selected.includes(connection.id)}
                              onToggle={() => {
                                if (
                                  !selected.includes(connection.id) &&
                                  sync &&
                                  selectedConnections.some(
                                    (item) =>
                                      validSocialMentions(
                                        body,
                                        item.provider,
                                        savedProviderSettings[item.provider]?.mentions,
                                      ).length > 0,
                                  )
                                ) {
                                  setBodyOverrides(
                                    Object.fromEntries(
                                      [...selectedConnections, connection].map((item) => [
                                        item.id,
                                        body,
                                      ]),
                                    ) as Partial<Record<SocialProvider, string>>,
                                  );
                                  setSync(false);
                                  toast.info("Sync turned off. Review @mentions on each platform.");
                                }
                                setSelected((current) =>
                                  current.includes(connection.id)
                                    ? current.filter((id) => id !== connection.id)
                                    : [...current, connection.id],
                                );
                                if (!selected.includes(connection.id)) {
                                  setEditorConnectionId(connection.id);
                                }
                              }}
                            />
                          ))}
                          {!data?.connections.length && (
                            <p className="text-sm text-muted-foreground">
                              Connect your social accounts in Settings → Integrations.
                            </p>
                          )}
                        </div>
                        {selectedConnections.length > 0 && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={sync}
                            aria-label="Sync"
                            title="Share one text across accounts. Turn off to customize each destination."
                            data-hover-guide="Share one text across accounts. Turn off to customize each destination."
                            onClick={() => toggleSync(!sync)}
                            className="ml-auto inline-flex h-9 shrink-0 items-center gap-2 rounded-[6px] border border-border/70 bg-white px-2.5 text-xs font-semibold text-[#17213a] transition-colors hover:bg-[#f2f5fb]"
                          >
                            Sync
                            <span
                              className={`relative h-5 w-8 shrink-0 rounded-[4px] transition-colors ${sync ? "bg-[#3478f6]" : "bg-[#b8c1d3]"}`}
                              aria-hidden="true"
                            >
                              <span
                                className={`absolute left-0 top-[3px] size-3.5 rounded-[3px] bg-white shadow-sm transition-transform ${sync ? "translate-x-[15px]" : "translate-x-[3px]"}`}
                              />
                            </span>
                          </button>
                        )}
                      </div>
                      {selectedConnections.length > 0 && (
                        <div className="border-t border-border/70 pt-2">
                          <div
                            className="flex items-center gap-2 overflow-x-auto whitespace-nowrap"
                            aria-label="Selected accounts"
                          >
                            {selectedConnections.map((connection) => (
                              <SelectedAccountTab
                                key={connection.id}
                                connection={connection}
                                active={connection.id === activeConnection?.id}
                                hasError={Boolean(providerErrors[connection.provider])}
                                onClick={() => setEditorConnectionId(connection.id)}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5 lg:overflow-hidden">
                      <div className="grid gap-4 lg:h-full lg:min-h-0 lg:grid-cols-2 lg:items-stretch lg:gap-0">
                        <div
                          data-testid="scheduler-compose-scroll"
                          className="min-w-0 pb-4 lg:min-h-0 lg:overflow-y-auto lg:pr-5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              {!activeConnection
                                ? "Main text"
                                : sync
                                  ? "Shared text"
                                  : `Custom text for ${activeConnection.displayName}`}
                            </span>
                            {activeConnection && (
                              <button
                                type="button"
                                className="font-semibold text-primary"
                                title={
                                  sync
                                    ? "Create separate text for each selected account"
                                    : "Replace this account’s text with the main text"
                                }
                                onClick={() => {
                                  if (sync) toggleSync(false);
                                  else {
                                    setBodyOverrides((current) => ({
                                      ...current,
                                      [activeConnection.id]: body,
                                    }));
                                    setAccountMentions((current) => ({
                                      ...current,
                                      [activeConnection.id]: [],
                                    }));
                                  }
                                }}
                              >
                                {sync ? "Customize for this network" : "Reset to main text"}
                              </button>
                            )}
                          </div>
                          {activeProvider === "twitter" && selectedXConnection && (
                            <div className="mt-5 rounded-2xl border border-border/70 bg-white p-4">
                              <p className="text-xs font-semibold text-muted-foreground">
                                X format
                              </p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  aria-pressed={xPostKind === "post" && !isXThread}
                                  onClick={() => {
                                    setXPostKind("post");
                                    setThreadReplies((current) => ({
                                      ...current,
                                      [selectedXConnection.id]: null,
                                    }));
                                  }}
                                  className={
                                    xPostKind === "post" && !isXThread
                                      ? micro.btnInk
                                      : micro.btnSoft
                                  }
                                >
                                  Post
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={Boolean(isXThread)}
                                  onClick={() => {
                                    setXPostKind("post");
                                    setThreadReplies((current) => ({
                                      ...current,
                                      [selectedXConnection.id]: current[selectedXConnection.id] || [
                                        "",
                                      ],
                                    }));
                                  }}
                                  className={isXThread ? micro.btnInk : micro.btnSoft}
                                >
                                  Thread
                                </button>
                                <button
                                  type="button"
                                  className={micro.btnSoft}
                                  disabled={!editorBody.trim()}
                                  onClick={() => {
                                    try {
                                      const parts = splitXThread(editorBody);
                                      if (parts.length < 2) {
                                        toast.info("This text already fits in one X post.");
                                        return;
                                      }
                                      setXPostKind("post");
                                      setSync(false);
                                      setBodyOverrides((current) => ({
                                        ...current,
                                        [selectedXConnection.id]: parts[0],
                                      }));
                                      setAccountMentions((current) => ({
                                        ...current,
                                        [selectedXConnection.id]: [],
                                      }));
                                      setThreadReplies((current) => ({
                                        ...current,
                                        [selectedXConnection.id]: parts.slice(1),
                                      }));
                                    } catch (error) {
                                      toast.error(
                                        error instanceof Error
                                          ? error.message
                                          : "This text could not be split.",
                                      );
                                    }
                                  }}
                                >
                                  Split into thread
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={xPostKind === "article"}
                                  onClick={() => {
                                    setXPostKind("article");
                                    setXCommunities({});
                                    setSync(true);
                                    setBody(editorBody);
                                    setBodyOverrides({});
                                    if (!xArticlePlainText(xArticle).trim() && editorBody.trim())
                                      setXArticle({
                                        cover: null,
                                        blocks: editorBody.split(/\r?\n/).map((text) => ({
                                          kind: "text",
                                          type: "unstyled",
                                          text,
                                        })),
                                      });
                                  }}
                                  disabled={
                                    selectedConnections.length !== 1 ||
                                    !selectedXConnection.xCapabilities?.canPublishArticles
                                  }
                                  className={xPostKind === "article" ? micro.btnInk : micro.btnSoft}
                                >
                                  Article
                                </button>
                              </div>
                              <p className="mt-2 text-xs text-muted-foreground">
                                {selectedXConnection.xCapabilities?.canPostLong
                                  ? "This X account can publish posts up to 25,000 characters."
                                  : "X Premium status is unavailable or this account has a 280-character limit."}
                                {selectedXConnection.xCapabilities?.canPublishArticles
                                  ? " Articles can include a cover, formatted text, inline images, and embedded X posts when X is the only destination."
                                  : " Articles require X Premium, Premium+, or an eligible organization account."}
                              </p>
                              {xPostKind === "post" && (
                                <XCommunityPicker
                                  value={xCommunities[selectedXConnection.id] || null}
                                  recent={recentXCommunities(
                                    data?.posts || [],
                                    selectedXConnection.id,
                                  )}
                                  onChange={(value) =>
                                    setXCommunities((current) => ({
                                      ...current,
                                      [selectedXConnection.id]: value,
                                    }))
                                  }
                                />
                              )}
                            </div>
                          )}

                          {showPostTitle && (
                            <div className="mt-4">
                              <label className="block">
                                <span className="flex items-end justify-between gap-3">
                                  <span className="text-xs font-semibold text-muted-foreground">
                                    {isXArticle
                                      ? "Article title"
                                      : activeProvider === "youtube"
                                        ? "YouTube title"
                                        : "Reddit title"}
                                  </span>
                                  <span className="text-[11px] tabular-nums text-muted-foreground">
                                    {editorTitle.length}/
                                    {isXArticle || activeProvider === "reddit" ? 300 : 100}
                                  </span>
                                </span>
                                <input
                                  value={editorTitle}
                                  onChange={(event) => {
                                    if (activeProvider === "youtube" && youtubeTitleSynced) {
                                      setBody(event.target.value);
                                      return;
                                    }
                                    if (activeProvider) {
                                      setPlatformTitles((current) => ({
                                        ...current,
                                        [activeProvider]: event.target.value,
                                      }));
                                    } else {
                                      setTitle(event.target.value);
                                    }
                                  }}
                                  placeholder={
                                    isXArticle
                                      ? "Give your Article a title"
                                      : youtubeFormat === "short"
                                        ? "A short title for the Shorts feed"
                                        : activeProvider === "youtube"
                                          ? "Give your video a clear title"
                                          : "Write a clear title"
                                  }
                                  className={`mt-2 ${micro.input}`}
                                />
                                {activeProvider === "youtube" && youtubeTitleSynced && (
                                  <span className="mt-2 block text-[11px] leading-4 text-muted-foreground">
                                    Editing this title also updates captions on the selected
                                    platforms. Turn off Sync to write a separate YouTube title.
                                  </span>
                                )}
                                {youtubeFormat === "short" && (
                                  <span className="mt-2 block text-[11px] leading-4 text-muted-foreground">
                                    The Shorts feed truncates long titles.
                                  </span>
                                )}
                              </label>
                              {activeProvider === "youtube" &&
                                !sync &&
                                selectedConnections.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => toggleSync(true)}
                                    className="mt-2 text-xs font-semibold text-[#3478f6] hover:underline"
                                  >
                                    Turn on Sync from YouTube title
                                  </button>
                                )}
                            </div>
                          )}

                          {isXArticle ? (
                            <XArticleEditor
                              article={xArticle}
                              onChange={updateArticle}
                              uploadImage={uploadArticleImage}
                              uploading={uploading}
                            />
                          ) : (
                            <div className="relative mt-6 block">
                              <span className="flex items-end justify-between gap-3">
                                <span
                                  id="scheduler-post-body-label"
                                  className={
                                    activeProviders.length
                                      ? "text-xs font-semibold text-muted-foreground"
                                      : "sr-only"
                                  }
                                >
                                  {isXArticle
                                    ? "Article body"
                                    : editorUsesCaption
                                      ? schedulerCaptionLabel(activeProviders)
                                      : activeProvider === "youtube"
                                        ? "Description"
                                        : "Post text"}
                                </span>
                                {activeProviders.length > 0 && (
                                  <span className="text-[11px] tabular-nums text-muted-foreground">
                                    {(activeProvider === "twitter" &&
                                    editorCaptionLimit === 280 &&
                                    !isXArticle
                                      ? xPostTextLength(editorBody)
                                      : activeProvider === "youtube"
                                        ? youtubeDescriptionBytes(
                                            usesCaption ? youtubeDescription : editorBody,
                                          )
                                        : editorBody.length
                                    ).toLocaleString()}
                                    /
                                    {(editorUsesCaption
                                      ? editorCaptionLimit
                                      : 5_000
                                    ).toLocaleString()}
                                    {activeProvider === "youtube" ? " bytes" : ""}
                                  </span>
                                )}
                              </span>
                              <textarea
                                ref={mentionTextareaRef}
                                aria-labelledby="scheduler-post-body-label"
                                aria-haspopup="listbox"
                                aria-expanded={Boolean(mentionRange && mentionPopup)}
                                aria-controls={
                                  mentionRange && mentionPopup
                                    ? "scheduler-mention-options"
                                    : undefined
                                }
                                aria-activedescendant={
                                  mentionRange && mentionOptions.length
                                    ? `scheduler-mention-option-${mentionSelection}`
                                    : undefined
                                }
                                value={
                                  activeProvider === "youtube" && usesCaption
                                    ? youtubeDescription
                                    : editorBody
                                }
                                onChange={(event) => {
                                  updateEditorBody(event.target.value);
                                  const range = mentionQueryAtCursor(
                                    event.target.value,
                                    event.target.selectionStart,
                                    activeProvider,
                                  );
                                  setMentionRange(
                                    range ? { ...range, provider: activeProvider || null } : null,
                                  );
                                  setMentionSelection(0);
                                }}
                                onClick={(event) => {
                                  const range = mentionQueryAtCursor(
                                    event.currentTarget.value,
                                    event.currentTarget.selectionStart,
                                    activeProvider,
                                  );
                                  setMentionRange(
                                    range ? { ...range, provider: activeProvider || null } : null,
                                  );
                                }}
                                onKeyDown={(event) => {
                                  if (!mentionRange || !mentionOptions.length) {
                                    if (event.key === "Escape") setMentionRange(null);
                                    return;
                                  }
                                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                                    event.preventDefault();
                                    setMentionSelection(
                                      (current) =>
                                        (current +
                                          (event.key === "ArrowDown" ? 1 : -1) +
                                          mentionOptions.length) %
                                        mentionOptions.length,
                                    );
                                  } else if (event.key === "Enter") {
                                    event.preventDefault();
                                    insertSelectedMention(
                                      mentionOptions[mentionSelection] || mentionOptions[0],
                                    );
                                  } else if (event.key === "Escape") {
                                    event.preventDefault();
                                    setMentionRange(null);
                                  }
                                }}
                                rows={10}
                                placeholder={
                                  isXArticle
                                    ? "Write your X Article"
                                    : schedulerCaptionPlaceholder(activeProviders)
                                }
                                className="mt-2 min-h-64 w-full resize-none bg-transparent font-ui-sans text-[26px] leading-relaxed outline-none placeholder:text-muted-foreground/45 sm:min-h-80 sm:text-[32px]"
                              />
                              {currentMentions.length > 0 && (
                                <p className="mt-2 text-xs text-muted-foreground">
                                  {currentMentions.length} mention
                                  {currentMentions.length === 1 ? "" : "s"} selected for{" "}
                                  {SOCIAL_PROVIDER_DEFINITIONS[activeProvider!].name}.{" "}
                                  {activeProvider === "twitter"
                                    ? "X links existing @handles in published posts. Choose a found account for the most reliable result."
                                    : activeProvider === "facebook" || activeProvider === "linkedin"
                                      ? "Verified Pages and organizations use native mentions. Public profiles may publish as plain text."
                                      : "This platform receives @handle text. Whether it becomes a profile link depends on the platform and account."}
                                </p>
                              )}
                              {mentionRange &&
                                mentionPopup &&
                                composeDialogRef.current &&
                                createPortal(
                                  <div
                                    id="scheduler-mention-options"
                                    role="listbox"
                                    aria-label="Accounts to mention"
                                    style={mentionPopup}
                                    className="absolute z-50 overflow-auto rounded-2xl border border-black/10 bg-white p-2 shadow-[0_20px_60px_-12px_rgba(23,33,58,.35)]"
                                  >
                                    <div className="px-3 py-2 text-xs font-semibold text-muted-foreground">
                                      {!activeProvider
                                        ? "Select a platform above to find accounts"
                                        : mentionRange.query.trim().length < 3
                                          ? "Type at least 3 letters to search"
                                          : mentionLookup.isFetching ||
                                              mentionSearch !== mentionRange.query
                                            ? "Looking up accounts…"
                                            : `Mention on ${SOCIAL_PROVIDER_DEFINITIONS[activeProvider].name}`}
                                    </div>
                                    {mentionOptions.map((option, index) => (
                                      <button
                                        key={`${option.provider}:${option.id}:${option.verified}`}
                                        id={`scheduler-mention-option-${index}`}
                                        role="option"
                                        aria-selected={mentionSelection === index}
                                        type="button"
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => insertSelectedMention(option)}
                                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-black/5 ${mentionSelection === index ? "bg-black/5" : ""}`}
                                      >
                                        {option.avatarUrl ? (
                                          <img
                                            src={option.avatarUrl}
                                            alt=""
                                            className="size-8 rounded-full object-cover"
                                          />
                                        ) : (
                                          <span className="flex size-8 items-center justify-center rounded-full bg-black/5 text-sm">
                                            @
                                          </span>
                                        )}
                                        <span className="min-w-0 flex-1">
                                          <span className="block truncate text-sm font-semibold">
                                            {option.name}
                                          </span>
                                          <span className="block truncate text-xs text-muted-foreground">
                                            {option.handle
                                              ? `@${option.handle}`
                                              : option.verified
                                                ? option.kind === "page"
                                                  ? "Page"
                                                  : option.name
                                                : "Account not verified"}
                                          </span>
                                          {option.detail && (
                                            <span className="block truncate text-[11px] text-muted-foreground">
                                              {option.detail}
                                            </span>
                                          )}
                                        </span>
                                        <span className="text-[10px] font-semibold text-muted-foreground">
                                          {option.verified
                                            ? "Tag"
                                            : option.id.startsWith("https://")
                                              ? "Profile"
                                              : "Text"}
                                        </span>
                                      </button>
                                    ))}
                                    {!mentionOptions.length &&
                                      !mentionLookup.isFetching &&
                                      mentionRange?.query === mentionSearch && (
                                        <p className="px-3 py-2 text-xs text-muted-foreground">
                                          {!activeProvider
                                            ? "Choose the social account this post will go to."
                                            : mentionRange.query.trim().length < 3
                                              ? "Suggestions appear after 3 letters."
                                              : mentionLookup.data?.detail ||
                                                (mentionRange.query
                                                  ? "No matching account yet. Keep typing the handle."
                                                  : "Type a name or handle to find an account.")}
                                        </p>
                                      )}
                                    {mentionLookup.data?.detail && mentionOptions.length > 0 && (
                                      <p className="px-3 py-2 text-xs text-muted-foreground">
                                        {mentionLookup.data.detail}
                                      </p>
                                    )}
                                    {mentionLookup.isError && (
                                      <p className="px-3 py-2 text-xs text-muted-foreground">
                                        Account lookup is unavailable. You can still insert the
                                        handle as text.
                                      </p>
                                    )}
                                  </div>,
                                  composeDialogRef.current,
                                )}
                            </div>
                          )}

                          {isXThread && activeConnection && (
                            <SchedulerThreadReplies
                              replies={threadReplies[activeConnection.id]!}
                              onChange={(replies) =>
                                setThreadReplies((current) => ({
                                  ...current,
                                  [activeConnection.id]: replies,
                                }))
                              }
                            />
                          )}
                          {activeProvider === "linkedin" && activeConnection && (
                            <SchedulerFirstComment
                              key={activeConnection.id}
                              value={firstComments[activeConnection.id] || ""}
                              canComment={Boolean(activeConnection.canFirstComment)}
                              onChange={(value) =>
                                setFirstComments((current) => ({
                                  ...current,
                                  [activeConnection.id]: value,
                                }))
                              }
                            />
                          )}

                          {activeProvider === "reddit" && (
                            <div
                              className={`mt-5 grid gap-4 border border-black/[0.08] p-4 sm:grid-cols-2 ${micro.soft}`}
                            >
                              <label className="block">
                                <span className="text-xs font-semibold text-muted-foreground">
                                  Community
                                </span>
                                <div className="mt-2 flex items-center rounded-2xl border border-black/[0.08] bg-[#f8faff] px-4 focus-within:border-[#3478f6]/45">
                                  <span className="text-sm text-muted-foreground">r/</span>
                                  <input
                                    list="reddit-community-options"
                                    value={redditCommunity}
                                    onChange={(event) =>
                                      setRedditCommunity(event.target.value.replace(/^r\//i, ""))
                                    }
                                    maxLength={21}
                                    placeholder="creators"
                                    className="min-w-0 flex-1 bg-transparent px-1 py-3 text-sm outline-none"
                                  />
                                  <datalist id="reddit-community-options">
                                    {(redditCommunities.data || []).map((community) => (
                                      <option key={community.name} value={community.name}>
                                        {community.title}
                                      </option>
                                    ))}
                                  </datalist>
                                </div>
                                <span className="mt-2 block text-[11px] leading-4 text-muted-foreground">
                                  {redditCommunities.isLoading
                                    ? "Loading your Reddit communities…"
                                    : redditCommunities.isError
                                      ? "Communities could not load. Reconnect Reddit or type a public community."
                                      : redditCommunities.data?.length
                                        ? `${redditCommunities.data.length} joined communities available. Bento verifies access before saving.`
                                        : "Type a public community. Bento verifies it before saving."}
                                </span>
                              </label>
                              <label className="block">
                                <span className="text-xs font-semibold text-muted-foreground">
                                  Post type
                                </span>
                                <select
                                  value={redditKind}
                                  onChange={(event) =>
                                    setRedditKind(event.target.value as "self" | "link")
                                  }
                                  className={`scheduler-select mt-2 ${micro.input}`}
                                >
                                  <option value="self">Text post</option>
                                  <option value="link">Link post</option>
                                </select>
                              </label>
                              {redditKind === "link" && (
                                <label className="block sm:col-span-2">
                                  <span className="text-xs font-semibold text-muted-foreground">
                                    Link URL
                                  </span>
                                  <input
                                    value={redditUrl}
                                    onChange={(event) => setRedditUrl(event.target.value)}
                                    inputMode="url"
                                    placeholder="https://example.com"
                                    className={`mt-2 ${micro.input}`}
                                  />
                                </label>
                              )}
                            </div>
                          )}

                          {media.length > 0 && (
                            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                              {media.map((item) => (
                                <div
                                  key={item.key}
                                  className={`group relative aspect-square overflow-hidden ${micro.soft}`}
                                >
                                  {item.mimeType.startsWith("video/") ? (
                                    <video
                                      src={item.url}
                                      className="size-full object-cover"
                                      muted
                                      playsInline
                                    />
                                  ) : isSchedulerDocument(item.mimeType) ? (
                                    <div className="flex size-full flex-col items-center justify-center gap-1 bg-zinc-900 px-2 text-center text-[10px] text-white/80">
                                      <span className="uppercase tracking-[0.14em] text-white/55">
                                        Doc
                                      </span>
                                      <span className="line-clamp-3">{item.name}</span>
                                    </div>
                                  ) : (
                                    <DecodedImage
                                      src={item.url}
                                      alt=""
                                      className="size-full object-cover"
                                    />
                                  )}
                                  <button
                                    type="button"
                                    aria-label={`Remove ${item.name}`}
                                    onClick={() =>
                                      setMedia((current) =>
                                        current.filter((mediaItem) => mediaItem.key !== item.key),
                                      )
                                    }
                                    className="absolute right-2 top-2 inline-flex size-8 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur"
                                  >
                                    <X className="size-4" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}

                          {hasVideo &&
                            (activeProvider === "youtube" ||
                              (activeProvider === "instagram" && instagramReelCover) ||
                              activeProvider === "tiktok") && (
                              <div className="mt-5 space-y-3">
                                <p className={micro.eyebrowMuted}>Thumbnails</p>
                                {activeProvider === "youtube" && (
                                  <ProviderComposeCard
                                    provider="youtube"
                                    title={youtubeFormat === "short" ? "YouTube Short" : "YouTube"}
                                    hint={
                                      youtubeFormat === "short"
                                        ? "Vertical or square, up to 3 minutes. Same upload as a regular video."
                                        : youtubeFormat === "video"
                                          ? "Custom thumbnail and visibility"
                                          : "Reading this video to see if YouTube will treat it as a Short."
                                    }
                                  >
                                    {youtubeFormat === "short" && (
                                      <p className="text-xs leading-5 text-muted-foreground">
                                        YouTube will treat this file as a Short. Bento can submit
                                        the selected image as its thumbnail after YouTube finishes
                                        processing the video. The Shorts feed plays the video
                                        instead of this image.
                                      </p>
                                    )}
                                    <input
                                      ref={youtubeThumbInputRef}
                                      type="file"
                                      accept="image/jpeg,image/png,image/webp"
                                      className="hidden"
                                      onChange={(event) => {
                                        const file = event.currentTarget.files?.[0];
                                        event.currentTarget.value = "";
                                        void prepareCoverImage(file, "youtube");
                                      }}
                                    />
                                    {primaryVideo && (
                                      <VideoCoverFramePicker
                                        video={primaryVideo}
                                        timestampMs={youtubeFrameMs}
                                        onChange={(timestampMs) =>
                                          changeCoverFrame("youtube", timestampMs)
                                        }
                                        onSelectFrame={(video, timestampMs) =>
                                          void selectVideoFrame(video, timestampMs, "youtube")
                                        }
                                        image={youtubeThumbnailMedia}
                                        aspect={youtubeFormat === "short" ? "portrait" : "video"}
                                        uploading={uploading}
                                        onPick={() => youtubeThumbInputRef.current?.click()}
                                        onRemove={() => removeCover("youtube")}
                                        hint={
                                          youtubeFormat === "short"
                                            ? "9:16 JPEG, up to 2 MB. 1080×1920 works best for Shorts."
                                            : "16:9 JPEG, up to 2 MB. Channels must be allowed to upload custom thumbnails."
                                        }
                                      />
                                    )}
                                    <label className="block max-w-sm">
                                      <span className="text-xs font-semibold text-muted-foreground">
                                        Visibility
                                      </span>
                                      <select
                                        value={youtubePrivacy}
                                        onChange={(event) => setYoutubePrivacy(event.target.value)}
                                        className={`scheduler-select mt-2 ${micro.input}`}
                                      >
                                        <option value="">Use YouTube default</option>
                                        <option value="private">Private</option>
                                        <option value="unlisted">Unlisted</option>
                                        <option value="public">Public</option>
                                      </select>
                                    </label>
                                  </ProviderComposeCard>
                                )}

                                {activeProvider === "instagram" && (
                                  <ProviderComposeCard
                                    provider="instagram"
                                    title="Instagram"
                                    hint="Set the AI info label and publishing options"
                                  >
                                    <label className="flex items-center gap-2 text-sm font-medium">
                                      <input
                                        type="checkbox"
                                        checked={instagramAiGenerated}
                                        onChange={(event) =>
                                          setInstagramAiGenerated(event.target.checked)
                                        }
                                      />
                                      Mark as AI-generated content
                                    </label>
                                    <p className="text-xs text-muted-foreground">
                                      Instagram will apply its AI info label to this post or Reel.
                                    </p>
                                    {instagramReelCover && (
                                      <>
                                        <label className="flex items-center gap-2 text-sm font-medium">
                                          <input
                                            type="checkbox"
                                            checked={instagramTrialReel}
                                            onChange={(event) =>
                                              setInstagramTrialReel(event.target.checked)
                                            }
                                          />
                                          Publish as a Trial Reel
                                        </label>
                                        {instagramTrialReel && (
                                          <label className="block max-w-sm">
                                            <span className="text-xs font-semibold text-muted-foreground">
                                              Graduation strategy
                                            </span>
                                            <select
                                              aria-label="Graduation strategy"
                                              value={instagramGraduationStrategy}
                                              onChange={(event) =>
                                                setInstagramGraduationStrategy(
                                                  event.target
                                                    .value as InstagramTrialGraduationStrategy,
                                                )
                                              }
                                              className={`scheduler-select mt-2 ${micro.input}`}
                                            >
                                              <option value="MANUAL">Manual</option>
                                              <option value="SS_PERFORMANCE">
                                                Automatic if it performs well
                                              </option>
                                            </select>
                                          </label>
                                        )}
                                        {primaryVideo && (
                                          <InstagramReelAudioEditor
                                            key={primaryVideo.key}
                                            video={primaryVideo}
                                            saved={activeInstagramReelAudio}
                                            catalogAudio={activeInstagramCatalogAudio}
                                            catalogConnectionId={catalogConnectionId}
                                            postId={editingPostId}
                                            onCatalogChange={(audio) => {
                                              setInstagramCatalogAudio(audio);
                                              if (audio) setInstagramReelAudio(null);
                                            }}
                                            busy={uploading || save.isPending}
                                            onChange={(audio) => {
                                              setInstagramReelAudio(audio);
                                              if (audio) setInstagramCatalogAudio(null);
                                            }}
                                            onProcessing={setMixingReelAudio}
                                            maxBytes={schedulerVideoByteLimit(
                                              ["instagram"],
                                              uploadLimitMb("video", data?.plan || "creator") *
                                                1024 ** 2,
                                            )}
                                            upload={async (file, signal) => {
                                              const uploaded = await uploadFileResult(
                                                file,
                                                "video",
                                                {
                                                  optimize: false,
                                                  signal,
                                                },
                                              );
                                              if (!uploaded.publicUrl)
                                                throw new Error(
                                                  "The mixed Reel upload could not finish.",
                                                );
                                              return { ...uploaded, url: uploaded.publicUrl };
                                            }}
                                          />
                                        )}
                                        <input
                                          ref={instagramCoverInputRef}
                                          type="file"
                                          accept="image/jpeg,image/png,image/webp"
                                          className="hidden"
                                          onChange={(event) => {
                                            const file = event.currentTarget.files?.[0];
                                            event.currentTarget.value = "";
                                            void prepareCoverImage(file, "instagram");
                                          }}
                                        />
                                        {primaryVideo && (
                                          <VideoCoverFramePicker
                                            video={primaryVideo}
                                            timestampMs={instagramFrameMs}
                                            onChange={(timestampMs) =>
                                              changeCoverFrame("instagram", timestampMs)
                                            }
                                            onSelectFrame={(video, timestampMs) =>
                                              void selectVideoFrame(video, timestampMs, "instagram")
                                            }
                                            image={instagramCoverMedia}
                                            aspect="portrait"
                                            uploading={uploading}
                                            onPick={() => instagramCoverInputRef.current?.click()}
                                            onRemove={() => removeCover("instagram")}
                                            hint="Portrait JPEG works best. This image is sent as the Reel cover."
                                          />
                                        )}
                                      </>
                                    )}
                                  </ProviderComposeCard>
                                )}

                                {activeProvider === "tiktok" && (
                                  <ProviderComposeCard
                                    provider="tiktok"
                                    title="TikTok"
                                    hint={
                                      primaryVideo
                                        ? "TikTok does not accept a custom thumbnail image. Pick a frame from this video."
                                        : `Post up to ${SOCIAL_PROVIDER_DEFINITIONS.tiktok.maxMedia} images as a TikTok photo carousel. The first image is the cover.`
                                    }
                                  >
                                    {tiktokCreatorInfo.isPending && (
                                      <p className="text-sm text-muted-foreground">
                                        Checking the latest TikTok posting options…
                                      </p>
                                    )}
                                    {tiktokCreatorInfo.isError && (
                                      <p className="text-sm text-rose-600">
                                        {tiktokCreatorInfo.error instanceof Error
                                          ? tiktokCreatorInfo.error.message
                                          : "Reconnect TikTok before posting."}
                                      </p>
                                    )}
                                    {tiktokCreatorInfo.data?.length ? (
                                      <p className="text-sm font-medium">
                                        Posting to{" "}
                                        {tiktokCreatorInfo.data
                                          .map((creator) => creator.nickname)
                                          .join(", ")}
                                      </p>
                                    ) : null}
                                    {tiktokCreatorInfo.isSuccess &&
                                      tiktokPrivacyOptions.length === 0 && (
                                        <p className="text-sm text-rose-600">
                                          {tiktokDirectPostAudited
                                            ? "The selected TikTok accounts have no common privacy option. Post to them separately."
                                            : "Only me is unavailable for this TikTok account. Public publishing requires the separate Direct Post audit."}
                                        </p>
                                      )}
                                    {primaryVideo && (
                                      <VideoCoverFramePicker
                                        video={primaryVideo}
                                        timestampMs={tiktokCoverMs}
                                        onChange={(timestampMs) =>
                                          changeCoverFrame("tiktok", timestampMs)
                                        }
                                      />
                                    )}
                                    <label className="block max-w-sm">
                                      <span className="text-xs font-semibold text-muted-foreground">
                                        Privacy
                                      </span>
                                      <select
                                        value={tiktokPrivacy}
                                        onChange={(event) => setTiktokPrivacy(event.target.value)}
                                        className={`scheduler-select mt-2 ${micro.input}`}
                                        disabled={!tiktokCreatorInfo.isSuccess}
                                      >
                                        <option value="">Choose privacy</option>
                                        {tiktokPrivacyOptions.map((option: string) => (
                                          <option key={option} value={option}>
                                            {TIKTOK_PRIVACY_LABELS[option] || option}
                                          </option>
                                        ))}
                                      </select>
                                      <span className="mt-2 block text-xs text-muted-foreground">
                                        {tiktokDirectPostAudited
                                          ? "Options come from TikTok for the selected account."
                                          : "TikTok's Direct Post audit is pending. Until approved, the TikTok account must be private and posts must use Only me."}
                                      </span>
                                    </label>
                                    <fieldset className="space-y-2">
                                      <legend className="text-xs font-semibold text-muted-foreground">
                                        Allow interactions
                                      </legend>
                                      <label className="flex items-center gap-2 text-sm">
                                        <input
                                          type="checkbox"
                                          checked={tiktokAllowComment}
                                          disabled={tiktokInteractionDisabled.comment}
                                          onChange={(event) =>
                                            setTiktokAllowComment(event.target.checked)
                                          }
                                        />
                                        Comments
                                        {tiktokInteractionDisabled.comment
                                          ? " (disabled in TikTok)"
                                          : ""}
                                      </label>
                                      {primaryVideo && (
                                        <label className="flex items-center gap-2 text-sm">
                                          <input
                                            type="checkbox"
                                            checked={tiktokAllowDuet}
                                            disabled={tiktokInteractionDisabled.duet}
                                            onChange={(event) =>
                                              setTiktokAllowDuet(event.target.checked)
                                            }
                                          />
                                          Duet
                                          {tiktokInteractionDisabled.duet
                                            ? " (disabled in TikTok)"
                                            : ""}
                                        </label>
                                      )}
                                      {primaryVideo && (
                                        <label className="flex items-center gap-2 text-sm">
                                          <input
                                            type="checkbox"
                                            checked={tiktokAllowStitch}
                                            disabled={tiktokInteractionDisabled.stitch}
                                            onChange={(event) =>
                                              setTiktokAllowStitch(event.target.checked)
                                            }
                                          />
                                          Stitch
                                          {tiktokInteractionDisabled.stitch
                                            ? " (disabled in TikTok)"
                                            : ""}
                                        </label>
                                      )}
                                    </fieldset>
                                    <div className="space-y-3">
                                      <label className="flex items-center gap-2 text-sm font-medium">
                                        <input
                                          type="checkbox"
                                          checked={tiktokAiGenerated}
                                          onChange={(event) =>
                                            setTiktokAiGenerated(event.target.checked)
                                          }
                                        />
                                        This {primaryVideo ? "video" : "post"} is AI-generated
                                      </label>
                                      <label className="flex items-center gap-2 text-sm font-medium">
                                        <input
                                          type="checkbox"
                                          checked={tiktokCommercial}
                                          onChange={(event) => {
                                            setTiktokCommercial(event.target.checked);
                                            if (!event.target.checked) {
                                              setTiktokOwnBrand(false);
                                              setTiktokBrandedContent(false);
                                            }
                                          }}
                                        />
                                        This post promotes a brand, product, or service
                                      </label>
                                      {tiktokCommercial && (
                                        <div className="ml-6 space-y-2">
                                          <label className="flex items-center gap-2 text-sm">
                                            <input
                                              type="checkbox"
                                              checked={tiktokOwnBrand}
                                              onChange={(event) =>
                                                setTiktokOwnBrand(event.target.checked)
                                              }
                                            />
                                            Your brand (promotional content)
                                          </label>
                                          <label className="flex items-center gap-2 text-sm">
                                            <input
                                              type="checkbox"
                                              checked={tiktokBrandedContent}
                                              disabled={tiktokPrivacy === "SELF_ONLY"}
                                              onChange={(event) =>
                                                setTiktokBrandedContent(event.target.checked)
                                              }
                                            />
                                            Branded content (paid partnership)
                                          </label>
                                          {tiktokPrivacy === "SELF_ONLY" && (
                                            <p className="text-xs text-muted-foreground">
                                              Paid partnerships cannot use Only me privacy.
                                            </p>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </ProviderComposeCard>
                                )}
                              </div>
                            )}

                          {!hasVideo && activeProvider === "youtube" && (
                            <label className="mt-5 block max-w-sm">
                              <span className="text-xs font-semibold text-muted-foreground">
                                YouTube visibility
                              </span>
                              <select
                                value={youtubePrivacy}
                                onChange={(event) => setYoutubePrivacy(event.target.value)}
                                className={`scheduler-select mt-2 ${micro.input}`}
                              >
                                <option value="">Use YouTube default</option>
                                <option value="private">Private</option>
                                <option value="unlisted">Unlisted</option>
                                <option value="public">Public</option>
                              </select>
                            </label>
                          )}

                          {activeProvider === "youtube" && (
                            <YouTubeSettings
                              key={activeConnection?.id || "youtube-settings"}
                              connectionId={activeConnection?.id}
                              value={youtubeOptions}
                              onChange={setYoutubeOptions}
                            />
                          )}

                          {(activeProvider === "twitter" || activeProvider === "facebook") && (
                            <SchedulerPostAutoDm
                              provider={activeProvider}
                              value={postAutoDms[activeProvider]}
                              onChange={(value) =>
                                setPostAutoDms((current) => ({
                                  ...current,
                                  [activeProvider]: value,
                                }))
                              }
                              blockReason={activeConnection?.autoDmBlockReason}
                            />
                          )}

                          {activeProvider === "instagram" && (
                            <div className="mt-5 rounded-2xl border border-border/70 bg-white/70 p-4">
                              <label className="flex items-center gap-3 text-sm font-semibold">
                                <input
                                  type="checkbox"
                                  checked={autoDmEnabled}
                                  onChange={(event) => setAutoDmEnabled(event.target.checked)}
                                />
                                Auto DM after this Instagram post goes live
                              </label>
                              <p className="mt-1 text-xs text-muted-foreground">
                                The automation starts only when Instagram confirms the post is
                                published.
                              </p>
                              {autoDmEnabled && (
                                <div className="mt-4 space-y-3">
                                  <AutoDmDelaySettings />
                                  <label className="block text-xs font-semibold text-muted-foreground">
                                    Trigger
                                    <select
                                      value={autoDmTrigger}
                                      onChange={(event) =>
                                        setAutoDmTrigger(event.target.value as typeof autoDmTrigger)
                                      }
                                      className={`scheduler-select mt-1 ${micro.input}`}
                                    >
                                      <option value="comment_keyword">
                                        Comment with a keyword
                                      </option>
                                      <option value="any_comment">Any comment</option>
                                    </select>
                                  </label>
                                  {autoDmTrigger === "comment_keyword" && (
                                    <div className="grid gap-3 sm:grid-cols-2">
                                      <label className="block text-xs font-semibold text-muted-foreground">
                                        Keyword
                                        <input
                                          value={autoDmKeyword}
                                          onChange={(event) => setAutoDmKeyword(event.target.value)}
                                          maxLength={80}
                                          placeholder="e.g. GUIDE"
                                          className={`mt-1 ${micro.input}`}
                                        />
                                      </label>
                                      <label className="block text-xs font-semibold text-muted-foreground">
                                        Match
                                        <select
                                          value={autoDmMatchType}
                                          onChange={(event) =>
                                            setAutoDmMatchType(
                                              event.target.value as typeof autoDmMatchType,
                                            )
                                          }
                                          className={`scheduler-select mt-1 ${micro.input}`}
                                        >
                                          <option value="contains">Contains keyword</option>
                                          <option value="exact">Exact comment</option>
                                        </select>
                                      </label>
                                    </div>
                                  )}
                                  <label className="block text-xs font-semibold text-muted-foreground">
                                    Excluded keywords (comma separated)
                                    <input
                                      value={autoDmExcludedKeywords}
                                      onChange={(event) =>
                                        setAutoDmExcludedKeywords(event.target.value)
                                      }
                                      placeholder="e.g. spam, stop"
                                      className={`mt-1 ${micro.input}`}
                                    />
                                  </label>
                                  <label className="block text-xs font-semibold text-muted-foreground">
                                    Opening message
                                    <textarea
                                      value={autoDmOpening}
                                      onChange={(event) => setAutoDmOpening(event.target.value)}
                                      maxLength={1000}
                                      rows={2}
                                      placeholder={autoDmDefaults.openingMessage}
                                      className={`mt-1 ${micro.input}`}
                                    />
                                  </label>
                                  <label className="block text-xs font-semibold text-muted-foreground">
                                    Confirmation reply
                                    <input
                                      value={autoDmButton}
                                      onChange={(event) => setAutoDmButton(event.target.value)}
                                      maxLength={20}
                                      placeholder={autoDmDefaults.confirmationButtonLabel}
                                      className={`mt-1 ${micro.input}`}
                                    />
                                  </label>
                                  <label className="flex items-center gap-2 text-xs font-semibold">
                                    <input
                                      type="checkbox"
                                      checked={autoDmPublicReply}
                                      onChange={(event) => {
                                        setAutoDmPublicReply(event.target.checked);
                                        if (
                                          event.target.checked &&
                                          !autoDmPublicReplies.some((reply) => reply.trim())
                                        ) {
                                          setAutoDmPublicReplies([
                                            ...autoDmDefaults.publicReplyMessages,
                                          ]);
                                        }
                                      }}
                                    />
                                    Reply publicly to matching comments
                                  </label>
                                  {autoDmPublicReply && (
                                    <InstagramPublicRepliesEditor
                                      value={autoDmPublicReplies}
                                      onChange={setAutoDmPublicReplies}
                                    />
                                  )}
                                  <label className="flex items-center gap-2 text-xs font-semibold">
                                    <input
                                      type="checkbox"
                                      checked={autoDmFollow}
                                      onChange={(event) => setAutoDmFollow(event.target.checked)}
                                    />
                                    Ask them to follow before delivery
                                  </label>
                                  {autoDmFollow && (
                                    <div className="grid gap-3 sm:grid-cols-2">
                                      <label className="block text-xs font-semibold text-muted-foreground sm:col-span-2">
                                        Follow prompt
                                        <textarea
                                          value={autoDmFollowPrompt}
                                          onChange={(event) =>
                                            setAutoDmFollowPrompt(event.target.value)
                                          }
                                          maxLength={700}
                                          rows={2}
                                          className={`mt-1 ${micro.input}`}
                                        />
                                      </label>
                                      <label className="block text-xs font-semibold text-muted-foreground">
                                        Maximum checks
                                        <select
                                          value={autoDmFollowChecks}
                                          onChange={(event) =>
                                            setAutoDmFollowChecks(Number(event.target.value))
                                          }
                                          className={`scheduler-select mt-1 ${micro.input}`}
                                        >
                                          {[1, 2, 3].map((count) => (
                                            <option key={count} value={count}>
                                              {count}
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                      <label className="block text-xs font-semibold text-muted-foreground">
                                        If they do not follow
                                        <select
                                          value={autoDmFollowFail}
                                          onChange={(event) =>
                                            setAutoDmFollowFail(
                                              event.target.value as typeof autoDmFollowFail,
                                            )
                                          }
                                          className={`scheduler-select mt-1 ${micro.input}`}
                                        >
                                          <option value="send_anyway">Send anyway</option>
                                          <option value="withhold">Do not send</option>
                                        </select>
                                      </label>
                                    </div>
                                  )}
                                  <label className="flex items-center gap-2 text-xs font-semibold">
                                    <input
                                      type="checkbox"
                                      checked={autoDmEmail}
                                      onChange={(event) => setAutoDmEmail(event.target.checked)}
                                    />
                                    Ask for email before delivery
                                  </label>
                                  {autoDmEmail && (
                                    <label className="block text-xs font-semibold text-muted-foreground">
                                      Email prompt
                                      <textarea
                                        value={autoDmEmailPrompt}
                                        onChange={(event) =>
                                          setAutoDmEmailPrompt(event.target.value)
                                        }
                                        maxLength={700}
                                        rows={2}
                                        className={`mt-1 ${micro.input}`}
                                      />
                                      <span className="mt-1 block font-normal">
                                        Bento records consent and saves the address to Audience.
                                      </span>
                                    </label>
                                  )}
                                  <label className="block text-xs font-semibold text-muted-foreground">
                                    DM after they confirm
                                    <textarea
                                      value={autoDmReply}
                                      onChange={(event) => setAutoDmReply(event.target.value)}
                                      maxLength={1000}
                                      rows={3}
                                      placeholder="Here are the details..."
                                      className={`mt-1 ${micro.input}`}
                                    />
                                  </label>
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <label className="block text-xs font-semibold text-muted-foreground">
                                      Final link button text (optional)
                                      <input
                                        value={autoDmLinkLabel}
                                        onChange={(event) => setAutoDmLinkLabel(event.target.value)}
                                        maxLength={20}
                                        placeholder="Get the guide"
                                        className={`mt-1 ${micro.input}`}
                                      />
                                    </label>
                                    <label className="block text-xs font-semibold text-muted-foreground">
                                      Secure destination URL
                                      <input
                                        value={autoDmLinkUrl}
                                        onChange={(event) => setAutoDmLinkUrl(event.target.value)}
                                        placeholder="https://…"
                                        className={`mt-1 ${micro.input}`}
                                      />
                                    </label>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {(activeProvider === "twitter" || activeProvider === "linkedin") && (
                            <SchedulerAutoRepost
                              network={activeProvider === "twitter" ? "X" : "LinkedIn"}
                              value={reposts[activeProvider]}
                              onChange={(value) =>
                                setReposts((current) => ({ ...current, [activeProvider]: value }))
                              }
                            />
                          )}

                          {activeProvider === "tiktok" && (
                            <p className="mt-4 text-xs text-muted-foreground">
                              By posting, you agree to TikTok&apos;s{" "}
                              {tiktokBrandedContent && (
                                <>
                                  <a
                                    href="https://www.tiktok.com/legal/page/global/bc-policy/en"
                                    target="_blank"
                                    rel="noreferrer"
                                    className="underline"
                                  >
                                    Branded Content Policy
                                  </a>{" "}
                                  and{" "}
                                </>
                              )}
                              <a
                                href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
                                target="_blank"
                                rel="noreferrer"
                                className="underline"
                              >
                                Music Usage Confirmation
                              </a>
                              .
                            </p>
                          )}
                        </div>

                        <PlatformPostPreview
                          activeConnection={previewConnection}
                          body={
                            previewConnection?.provider === "youtube" && usesCaption
                              ? youtubeDescription
                              : !sync && previewConnection
                                ? (bodyOverrides[previewConnection.id] ?? body)
                                : body
                          }
                          title={
                            previewConnection
                              ? (platformTitles[previewConnection.provider] ?? title)
                              : title
                          }
                          xPostKind={xPostKind}
                          xArticle={xArticle}
                          xCommunity={
                            previewConnection ? xCommunities[previewConnection.id] || null : null
                          }
                          media={
                            activeProvider === "instagram" && activeInstagramReelAudio
                              ? [activeInstagramReelAudio.video]
                              : media
                          }
                          youtubeThumbnail={youtubeThumbnailMedia}
                          youtubeFormat={youtubeFormat}
                          instagramCover={instagramReelCover ? instagramCoverMedia : null}
                          tiktokPrivacy={tiktokPrivacy}
                          youtubePrivacy={youtubePrivacy}
                          redditCommunity={redditCommunity}
                          redditKind={redditKind}
                          redditUrl={redditUrl}
                          onAvatarError={repairAvatar}
                        />
                      </div>
                    </div>

                    <div className="shrink-0 border-t border-border/70 bg-[#f7f8fc] px-4 py-2 sm:px-5">
                      {(submitError || autosaveError) && (
                        <div
                          role="alert"
                          className="mb-2 flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                        >
                          <p className="min-w-0 flex-1 break-words">
                            {submitError || autosaveError}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setSubmitError(null);
                              setAutosaveError(null);
                            }}
                            className="shrink-0 underline"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                      {uploadError && (
                        <div
                          role="alert"
                          className="mb-2 flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                        >
                          <p className="min-w-0 flex-1 break-words">{uploadError}</p>
                          <button
                            type="button"
                            className="shrink-0 underline underline-offset-2"
                            onClick={() => setUploadError(null)}
                            title="Continue with the media already added"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                      {mediaProgress && (
                        <div
                          className="mb-2 rounded-lg border border-primary/10 bg-white px-3 py-2"
                          role="status"
                          aria-live="polite"
                        >
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <span className="min-w-0 truncate">
                              <span className="font-medium">{mediaProgress.label}</span>
                              <span
                                className="ml-2 text-muted-foreground"
                                title={mediaProgress.name}
                              >
                                {mediaProgress.name}
                              </span>
                            </span>
                            <button
                              type="button"
                              className="shrink-0 text-muted-foreground hover:text-foreground"
                              onClick={() => mediaUploadController.current?.abort()}
                            >
                              Cancel
                            </button>
                          </div>
                          <div
                            className="mt-2 h-1.5 overflow-hidden rounded-full bg-primary/10"
                            role="progressbar"
                            aria-label={mediaProgress.label}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={Math.round(mediaProgress.fraction * 100)}
                          >
                            <div
                              className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
                              style={{ width: `${Math.max(2, mediaProgress.fraction * 100)}%` }}
                            />
                          </div>
                        </div>
                      )}
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={openMediaPicker}
                          disabled={uploading || isXArticle}
                          title={mediaCompatibility.summary}
                          className={`${micro.btnSoft} h-9 shrink-0 px-3 text-xs ${
                            mediaCompatibility.disabled ||
                            media.length >= mediaCompatibility.maxMedia
                              ? "cursor-not-allowed opacity-50"
                              : ""
                          }`}
                        >
                          {uploading ? (
                            <LoaderCircle className="size-4 animate-spin" />
                          ) : (
                            <ImagePlus className="size-4" />
                          )}
                          Add media
                        </button>
                        {activeConnection && !isXArticle && (
                          <SchedulerRewrite
                            key={activeConnection.id}
                            connection={activeConnection}
                            body={
                              activeProvider === "youtube" && usesCaption
                                ? youtubeDescription
                                : editorBody
                            }
                            onApply={(text) => {
                              if (activeProvider === "youtube" && usesCaption) {
                                updateEditorBody(text);
                                return;
                              }
                              setSync(false);
                              setBodyOverrides((current) => ({
                                ...current,
                                [activeConnection.id]: text,
                              }));
                              setAccountMentions((current) => ({
                                ...current,
                                [activeConnection.id]: remapSocialMentions(
                                  editorBody,
                                  text,
                                  validSocialMentions(
                                    editorBody,
                                    activeConnection.provider,
                                    current[activeConnection.id] ||
                                      savedProviderSettings[activeConnection.provider]?.mentions,
                                  ),
                                ),
                              }));
                            }}
                          />
                        )}
                        <input
                          ref={mediaInputRef}
                          type="file"
                          accept={mediaCompatibility.accept}
                          multiple={mediaCompatibility.maxMedia > 1}
                          className="hidden"
                          onChange={(event) => {
                            const files = Array.from(event.currentTarget.files || []);
                            event.currentTarget.value = "";
                            void uploadFiles(files);
                          }}
                        />
                        {autosaveStatus !== "idle" && (
                          <span role="status" className="shrink-0 text-xs text-muted-foreground">
                            {autosaveStatus === "saving"
                              ? "Saving…"
                              : autosaveStatus === "saved"
                                ? "Saved"
                                : "Draft not saved"}
                          </span>
                        )}
                        <div className="ml-auto flex w-full min-w-0 flex-wrap items-center gap-2 lg:w-auto lg:flex-nowrap">
                          <label className="sr-only" htmlFor="scheduler-publish-at">
                            Publish at
                          </label>
                          <input
                            id="scheduler-publish-at"
                            aria-describedby="scheduler-publish-timezone"
                            type="datetime-local"
                            value={scheduledAt}
                            min={minimumScheduleInput(schedulerTimeZone)}
                            onChange={(event) => setScheduledAt(event.target.value)}
                            className={`${micro.input} h-9 w-full px-2 py-1 text-xs lg:w-[172px]`}
                          />
                          <Link
                            id="scheduler-publish-timezone"
                            to="/settings"
                            className="text-xs text-muted-foreground underline underline-offset-2"
                          >
                            Timezone: {schedulerTimeZone.replaceAll("_", " ")}
                          </Link>
                          <div
                            role="group"
                            aria-label="Schedule options"
                            className="scheduler-schedule-actions inline-flex min-w-max flex-1 gap-0 overflow-hidden rounded-xl shadow-sm lg:flex-none"
                          >
                            <SchedulerActionButton
                              label="Schedule"
                              issues={schedulingBlockers}
                              onAction={() => save.mutate({ publishNow: false })}
                              onOpenConnection={setEditorConnectionId}
                              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-none bg-[#ff922b] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#f58218]"
                            >
                              <CalendarClock className="size-4" /> Schedule
                            </SchedulerActionButton>
                            <SchedulerActionButton
                              label="Schedule at the next posting slot"
                              issues={postingBlockers}
                              onAction={scheduleAtNextSlot}
                              onOpenConnection={setEditorConnectionId}
                              className="inline-flex size-9 shrink-0 items-center justify-center rounded-none border-l border-white/25 bg-[#ff922b] text-white transition-colors hover:bg-[#f58218]"
                            >
                              <ChevronRight className="size-4" />
                            </SchedulerActionButton>
                          </div>
                          <SchedulerActionButton
                            label="Publish now"
                            issues={postingBlockers}
                            onAction={() => save.mutate({ publishNow: true })}
                            onOpenConnection={setEditorConnectionId}
                            busy={publishingNow}
                            className={`${micro.btnPrimary} h-9 min-w-0 flex-1 px-3 text-xs lg:flex-none`}
                          >
                            {publishingNow ? (
                              <LoaderCircle className="size-4 animate-spin" />
                            ) : (
                              <Send className="size-4" />
                            )}
                            {publishingNow ? "Publishing…" : "Publish now"}
                          </SchedulerActionButton>
                        </div>
                      </div>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>

              <SchedulerMediaPicker
                open={mediaPickerOpen && composeOpen}
                onOpenChange={setMediaPickerOpen}
                initialPrompt={editorBody}
                onUpload={() => mediaInputRef.current?.click()}
                onSelect={(photo) => {
                  if (
                    !mediaCompatibility.allowedKinds.includes("image") ||
                    media.length >= mediaCompatibility.maxMedia
                  ) {
                    toast.error(mediaCompatibility.summary);
                    return false;
                  }
                  if (!media.some((item) => item.key === photo.key))
                    setMedia((current) => [...current, photo]);
                  return true;
                }}
              />
              <AlertDialog open={discardPromptOpen} onOpenChange={setDiscardPromptOpen}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Save this post?</AlertDialogTitle>
                    <AlertDialogDescription>
                      You have changes that have not been saved. Save them as a draft or discard
                      them before closing.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  {!canSaveDraft && (
                    <p className="text-sm text-muted-foreground">
                      {editingPostStatus !== null &&
                      editingPostStatus !== "draft" &&
                      !selected.length
                        ? "Select an account before saving this scheduled post as a draft."
                        : "Add text or media before saving this draft."}
                    </p>
                  )}
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep editing</AlertDialogCancel>
                    <button
                      type="button"
                      disabled={!canSaveDraft}
                      onClick={() => save.mutate({ publishNow: false, asDraft: true })}
                      className={`${micro.btnSoft} disabled:cursor-not-allowed disabled:opacity-45`}
                    >
                      Save draft
                    </button>
                    <AlertDialogAction
                      onClick={closeCompose}
                      className="bg-rose-600 text-white hover:bg-rose-700"
                    >
                      Discard
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>

              <AlertDialog
                open={Boolean(postPendingDelete)}
                onOpenChange={(open) => {
                  if (!open && !deletePost.isPending) setPostPendingDelete(null);
                }}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this post?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {postPendingDelete?.status === "published" ||
                      postPendingDelete?.status === "partially_failed"
                        ? "This removes the record from Bento only. Published posts stay on their social networks."
                        : "Are you sure you want to delete this post? This action cannot be undone."}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={deletePost.isPending}>Keep post</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={deletePost.isPending}
                      onClick={(event) => {
                        event.preventDefault();
                        if (postPendingDelete) deletePost.mutate(postPendingDelete);
                      }}
                      className="bg-rose-600 text-white hover:bg-rose-700"
                    >
                      {deletePost.isPending ? "Deleting…" : "Delete"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>

              <PostingTimesDialog
                open={postingSettingsOpen}
                schedule={data?.postingSchedule}
                saving={saveSchedule.isPending}
                onOpenChange={setPostingSettingsOpen}
                onSave={(schedule) => saveSchedule.mutate(schedule)}
              />
            </div>
          )}
        </MicroAppTabMotion>
      </div>
    </main>
  );
}

function PlatformPostPreview({
  activeConnection,
  body,
  title,
  xPostKind,
  xArticle,
  xCommunity,
  media,
  youtubeThumbnail,
  youtubeFormat,
  instagramCover,
  tiktokPrivacy,
  youtubePrivacy,
  redditCommunity,
  redditKind,
  redditUrl,
  onAvatarError,
}: {
  activeConnection: SchedulerConnection | null;
  body: string;
  title: string;
  xPostKind: "post" | "article";
  xArticle: XArticleDocument;
  xCommunity: XCommunity | null;
  media: SchedulerMedia[];
  youtubeThumbnail: SchedulerMedia | null;
  youtubeFormat: YouTubePostFormat | null;
  instagramCover: SchedulerMedia | null;
  tiktokPrivacy: string;
  youtubePrivacy: string;
  redditCommunity: string;
  redditKind: "self" | "link";
  redditUrl: string;
  onAvatarError?: (connectionId: string) => void;
}) {
  const verticalVideo =
    !!activeConnection &&
    media.some((item) => item.mimeType.startsWith("video/")) &&
    (activeConnection.provider === "instagram" ||
      activeConnection.provider === "tiktok" ||
      (activeConnection.provider === "youtube" && youtubeFormat === "short"));
  return (
    <section
      data-testid="scheduler-preview-pane"
      className="min-w-0 overflow-hidden border-t border-border/70 pt-3 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:border-l lg:border-t-0 lg:py-0 lg:pl-4"
      aria-label="Live preview"
    >
      {activeConnection?.provider === "twitter" && xPostKind === "article" ? (
        <div
          data-testid="x-article-preview-scroll"
          className={`${micro.soft} mt-2 max-h-[24rem] overflow-y-auto p-2 lg:min-h-0 lg:max-h-none lg:flex-1`}
        >
          <XArticlePreview
            connection={activeConnection}
            title={title}
            article={xArticle}
            onAvatarError={() => onAvatarError?.(activeConnection.id)}
          />
          <p className="mx-auto mt-3 max-w-[600px] text-xs text-muted-foreground">
            X-style reader preview. X may render the published Article differently across devices
            and feeds.
          </p>
        </div>
      ) : (
        <ScrollablePreview verticalVideo={verticalVideo}>
          <div className={verticalVideo ? "flex h-full min-h-0 justify-center" : "mt-2"}>
            {activeConnection ? (
              <div
                className={
                  verticalVideo
                    ? "flex h-full min-h-0 max-w-full justify-center"
                    : "[&>div]:w-full [&>div]:max-w-none"
                }
              >
                <ProviderPostPreview
                  connection={activeConnection}
                  body={body}
                  xCommunity={xCommunity}
                  title={title}
                  media={media}
                  youtubeThumbnail={youtubeThumbnail}
                  youtubeFormat={youtubeFormat}
                  instagramCover={instagramCover}
                  tiktokPrivacy={tiktokPrivacy}
                  youtubePrivacy={youtubePrivacy}
                  redditCommunity={redditCommunity}
                  redditKind={redditKind}
                  redditUrl={redditUrl}
                  onAvatarError={() => onAvatarError?.(activeConnection.id)}
                />
              </div>
            ) : (
              <div
                className={`${micro.empty} flex min-h-48 items-center justify-center px-6 text-sm text-muted-foreground`}
              >
                Select a connected account above to see its platform preview.
              </div>
            )}
          </div>
        </ScrollablePreview>
      )}
    </section>
  );
}

function ScrollablePreview({
  children,
  verticalVideo = false,
}: {
  children: ReactNode;
  verticalVideo?: boolean;
}) {
  return (
    <div
      data-testid="scheduler-preview-scroll"
      className={
        verticalVideo
          ? "h-[min(70dvh,620px)] min-h-0 overflow-hidden pt-2 lg:h-auto lg:flex-1"
          : "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4"
      }
    >
      {children}
    </div>
  );
}

function postingSlotLabel(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    new Date(2000, 0, 1, hour, minute),
  );
}

export function SchedulerStatusLine({
  connections,
  posts,
  onAvatarError,
}: {
  connections: SchedulerConnection[];
  posts: SchedulerPost[];
  onAvatarError?: (connectionId: string) => void;
}) {
  useEffect(() => {
    for (const connection of connections) {
      if (connection.avatarUrl) continue;
      onAvatarError?.(connection.id);
    }
  }, [connections, onAvatarError]);
  const scheduled = posts.filter((post) => post.status === "scheduled").length;
  const publishing = posts.filter((post) => post.status === "publishing").length;
  const published = posts.filter((post) => post.status === "published").length;
  return (
    <div className="grid min-h-9 w-full grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)_1px_minmax(0,1fr)] items-center gap-x-1.5 gap-y-2 rounded-xl bg-[#e8f2ff] px-3 py-2.5 text-[11px] font-semibold text-[#31577f] min-[360px]:px-4 sm:flex sm:w-auto sm:flex-nowrap sm:gap-2.5 sm:px-2.5 sm:py-0">
      <div className="col-span-5 col-start-1 row-start-1 flex min-w-0 items-center justify-self-start gap-1.5 pl-1">
        <div className="flex -space-x-1.5" aria-label={`${connections.length} connected accounts`}>
          {connections.slice(0, 4).map((connection) => {
            const platform = SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name;
            const username = connection.handle.trim() || connection.displayName;
            return (
              <span
                key={connection.id}
                tabIndex={0}
                aria-label={`${platform}, ${username}`}
                data-hover-guide={`${platform} · ${username}`}
                className="group/avatar relative z-0 block size-5 shrink-0 outline-none hover:z-20 focus-visible:z-20 sm:size-6"
              >
                <PreviewAvatar
                  connection={connection}
                  onError={() => onAvatarError?.(connection.id)}
                  className="!size-5 border-2 border-[#e8f2ff] transition-transform duration-150 ease-out group-hover/avatar:scale-125 group-focus-visible/avatar:scale-125 motion-reduce:transition-none sm:!size-6"
                />
              </span>
            );
          })}
        </div>
        <span className="h-4 w-px shrink-0 bg-[#6e9ac6]/35" aria-hidden="true" />
        <span className="whitespace-nowrap tabular-nums">{connections.length} connected</span>
      </div>
      <span className="hidden h-3 w-px bg-[#6e9ac6]/35 sm:block" aria-hidden="true" />
      <span className="col-start-1 row-start-2 justify-self-center whitespace-nowrap tabular-nums">
        {scheduled} scheduled
      </span>
      <span
        className="col-start-2 row-start-2 h-full w-px bg-[#6e9ac6]/35 sm:h-3"
        aria-hidden="true"
      />
      <span className="col-start-3 row-start-2 justify-self-center whitespace-nowrap tabular-nums">
        {publishing} publishing
      </span>
      <span
        className="col-start-4 row-start-2 h-full w-px bg-[#6e9ac6]/35 sm:h-3"
        aria-hidden="true"
      />
      <span className="col-start-5 row-start-2 justify-self-center whitespace-nowrap tabular-nums">
        {published} published
      </span>
    </div>
  );
}

function SchedulerCalendarView({
  posts,
  connections,
  postingSchedule,
  canCreate = false,
  canReschedule = false,
  onCreateForDate,
  onEditPost,
  onDuplicatePost,
  onRetryPost,
  onDeletePost,
  onOpenPostingSettings,
  onReschedule,
  onAvatarError,
}: {
  posts: SchedulerPost[];
  connections: SchedulerConnection[];
  postingSchedule?: PostingSchedule;
  canCreate?: boolean;
  canReschedule?: boolean;
  onCreateForDate?: (date: Date, slotTime?: string) => void;
  onEditPost: (post: SchedulerPost) => void;
  onDuplicatePost: (post: SchedulerPost) => void;
  onRetryPost: (post: SchedulerPost) => void;
  onDeletePost: (post: SchedulerPost) => void;
  onOpenPostingSettings: () => void;
  onReschedule: (postId: string, scheduledAt: string) => void;
  onAvatarError?: (connectionId: string) => void;
}) {
  const [view, setView] = useState<"month" | "week">("week");
  const calendarTimeZone = postingSchedule?.timezone || browserTimeZone();
  const [cursor, setCursor] = useState(() => socialCalendarToday(calendarTimeZone));
  const [expandedSlotDays, setExpandedSlotDays] = useState<Set<string>>(() => new Set());
  const dates = socialCalendarDates(cursor, view);
  const postsByDate = new Map<string, SchedulerPost[]>();
  const postSlots = new Map<string, { date: string; time: string }>();

  for (const post of posts) {
    if (!isSocialCalendarPost(post)) continue;
    const slot = postingSchedule ? matchingPostingSlot(post.scheduledAt, postingSchedule) : null;
    if (slot) postSlots.set(post.id, slot);
    const key =
      slot?.date || isoToZonedDateTimeInput(post.scheduledAt, calendarTimeZone).slice(0, 10);
    postsByDate.set(key, [...(postsByDate.get(key) || []), post]);
  }
  for (const dayPosts of postsByDate.values()) {
    dayPosts.sort(
      (left, right) =>
        new Date(left.scheduledAt || left.createdAt).getTime() -
        new Date(right.scheduledAt || right.createdAt).getTime(),
    );
  }

  const move = (amount: number) =>
    setCursor((current) => {
      const next = new Date(current);
      if (view === "month") next.setMonth(next.getMonth() + amount, 1);
      else next.setDate(next.getDate() + amount * 7);
      return next;
    });
  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!canReschedule) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };
  const handleDrop = (event: DragEvent<HTMLElement>, date: Date, slotTime?: string) => {
    event.preventDefault();
    if (!canReschedule) return;
    if (!isSchedulableCalendarDay(date, new Date(), calendarTimeZone)) {
      toast.error("Pick today or a future day to reschedule.");
      return;
    }
    const postId =
      event.dataTransfer.getData(CALENDAR_POST_DRAG_MIME) ||
      event.dataTransfer.getData("text/plain");
    const post = posts.find((item) => item.id === postId);
    if (!post || !RESCHEDULABLE_POST_STATUSES.has(post.status)) return;
    const nextScheduledAt = scheduledAtForDroppedPost(
      post,
      date,
      postingSchedule?.timezone || browserTimeZone(),
      slotTime,
    );
    if (!nextScheduledAt) {
      toast.error("Choose a valid posting time.");
      return;
    }
    if (new Date(nextScheduledAt).getTime() < Date.now() + 60_000) {
      toast.error("That posting slot has already passed.");
      return;
    }
    onReschedule(post.id, nextScheduledAt);
  };
  const firstDate = dates[0];
  const lastDate = dates.at(-1)!;
  const heading =
    view === "month"
      ? new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(cursor)
      : `${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(firstDate)} – ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(lastDate)}`;
  const todayKey = socialCalendarDateKey(socialCalendarToday(calendarTimeZone));

  return (
    <MicroAppPanel className="overflow-hidden">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className={micro.eyebrowMuted}>Publishing calendar</p>
          <h2 className="mt-1 font-ui-display text-3xl">{heading}</h2>
        </div>
        <div className="flex w-full flex-col gap-3 xl:w-auto xl:flex-row xl:items-center">
          <SchedulerStatusLine
            connections={connections}
            posts={posts}
            onAvatarError={onAvatarError}
          />
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <div
              className="grid h-11 w-full grid-cols-2 items-center rounded-[10px] border border-black/[0.06] bg-[#f2f5fb] p-1 sm:w-auto"
              aria-label="Calendar view"
            >
              {(["week", "month"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  data-micro-app-tab
                  onClick={() => setView(option)}
                  className={`inline-flex h-8 items-center justify-center self-center rounded-md px-4 text-xs font-semibold capitalize ${
                    view === option
                      ? "bg-background text-[#17213a] shadow-sm"
                      : "text-muted-foreground"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
            <div className="grid w-full grid-cols-[2.5rem_minmax(0,1fr)_2.5rem_2.5rem] gap-2 sm:flex sm:w-auto sm:items-center">
              <button
                type="button"
                onClick={() => move(-1)}
                aria-label={`Previous ${view}`}
                className={`${micro.btnSoft} size-10 rounded-lg px-0 py-0`}
              >
                <ChevronLeft className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => setCursor(socialCalendarToday(calendarTimeZone))}
                className={`${micro.btnSoft} h-10 w-full rounded-lg px-3 text-xs sm:w-auto`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => move(1)}
                aria-label={`Next ${view}`}
                className={`${micro.btnSoft} size-10 rounded-lg px-0 py-0`}
              >
                <ChevronRight className="size-4" />
              </button>
              <button
                type="button"
                onClick={onOpenPostingSettings}
                aria-label="Posting time settings"
                title="Posting times"
                className={`${micro.btnSoft} size-10 rounded-lg px-0 py-0 text-[#17213a]`}
              >
                <Settings className="size-5" strokeWidth={2.25} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-6 overflow-hidden rounded-[22px] border border-border/70 sm:overflow-x-auto">
        <div
          className="min-w-0 sm:min-w-[760px]"
          role="grid"
          aria-label={`${view} publishing calendar`}
        >
          <div
            className="hidden grid-cols-7 border-b border-border/70 bg-[#f2f5fb] sm:grid"
            role="row"
          >
            {dates.slice(0, 7).map((date) => (
              <div
                key={socialCalendarDateKey(date)}
                role="columnheader"
                className="px-3 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
              >
                {new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date)}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-7">
            {dates.map((date, index) => {
              const key = socialCalendarDateKey(date);
              const dayPosts = postsByDate.get(key) || [];
              const outsideMonth = view === "month" && date.getMonth() !== cursor.getMonth();
              const canCreateOnDay =
                canCreate &&
                Boolean(onCreateForDate) &&
                isSchedulableCalendarDay(date, new Date(), calendarTimeZone);
              const daySlots = (postingSchedule?.slots || [])
                .filter((slot) => slot.day === date.getDay())
                .sort((left, right) => left.time.localeCompare(right.time));
              const slotLimit = view === "month" ? 2 : 4;
              const slotsExpanded = expandedSlotDays.has(key);
              const postsBySlot = new Map<string, SchedulerPost[]>();
              const slottedPostIds = new Set<string>();
              for (const post of dayPosts) {
                const time = postSlots.get(post.id)?.time;
                if (!time) continue;
                postsBySlot.set(time, [...(postsBySlot.get(time) || []), post]);
                slottedPostIds.add(post.id);
              }
              const visibleSlots = slotsExpanded
                ? daySlots
                : daySlots.filter((slot, index) => index < slotLimit || postsBySlot.has(slot.time));
              const hiddenSlotCount = daySlots.length - visibleSlots.length;
              const unslottedPosts = dayPosts.filter((post) => !slottedPostIds.has(post.id));
              const visibleUnslottedPosts = unslottedPosts.slice(0, view === "month" ? 3 : 8);
              return (
                <div
                  key={key}
                  role="gridcell"
                  onDragOver={handleDragOver}
                  onDrop={(event) => handleDrop(event, date)}
                  className={`min-h-36 border-border/70 p-2 ${index ? "border-t sm:border-t-0" : ""} ${
                    index % 7 ? "sm:border-l" : ""
                  } ${
                    index >= 7 ? "sm:border-t" : ""
                  } ${outsideMonth ? "bg-accent/20 text-muted-foreground" : "bg-background/55"}`}
                >
                  <div className="mb-2 flex items-center justify-between gap-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground sm:hidden">
                        {new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date)}
                      </span>
                      <div
                        className={`flex size-7 items-center justify-center rounded-full text-xs font-semibold ${
                          key === todayKey ? "bg-primary text-primary-foreground" : ""
                        }`}
                      >
                        {date.getDate()}
                      </div>
                    </div>
                    {canCreateOnDay && (
                      <button
                        type="button"
                        onClick={() => onCreateForDate?.(date)}
                        aria-label={`Create post on ${new Intl.DateTimeFormat(undefined, {
                          weekday: "long",
                          month: "long",
                          day: "numeric",
                        }).format(date)}`}
                        className="inline-flex size-7 items-center justify-center rounded-full border border-border/80 bg-background/90 text-muted-foreground transition hover:border-primary/40 hover:bg-primary hover:text-primary-foreground"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {[
                      ...visibleSlots.map((slot) => ({
                        time: slot.time,
                        slot,
                        post: null as SchedulerPost | null,
                      })),
                      ...visibleUnslottedPosts.map((post) => ({
                        time: isoToZonedDateTimeInput(post.scheduledAt!, calendarTimeZone).slice(
                          11,
                          16,
                        ),
                        slot: null,
                        post,
                      })),
                    ]
                      .sort((a, b) => a.time.localeCompare(b.time))
                      .map((entry) => {
                        if (entry.post) {
                          const post = entry.post;
                          return (
                            <CalendarPost
                              key={post.id}
                              post={post}
                              timeZone={calendarTimeZone}
                              canReschedule={canReschedule}
                              onEdit={() => onEditPost(post)}
                              onDuplicate={() => onDuplicatePost(post)}
                              onRetry={() => onRetryPost(post)}
                              onDelete={() => onDeletePost(post)}
                            />
                          );
                        }
                        const slot = entry.slot!;
                        const slotPosts = postsBySlot.get(slot.time) || [];
                        const visibleSlotPosts = slotPosts.slice(0, view === "month" ? 2 : 6);
                        return (
                          <div
                            key={slot.time}
                            onDragOver={(event) => {
                              event.stopPropagation();
                              handleDragOver(event);
                            }}
                            onDrop={(event) => {
                              event.stopPropagation();
                              handleDrop(event, date, slot.time);
                            }}
                            className="w-full rounded-[10px] border border-dashed border-[#31577f]/30 bg-[#e8f2ff]/65 p-1.5 transition-[border-color,background-color] duration-150 hover:border-[#31577f]/50 hover:bg-[#e8f2ff]"
                          >
                            <button
                              type="button"
                              onClick={() => canCreateOnDay && onCreateForDate?.(date, slot.time)}
                              className="flex min-h-8 w-full items-center justify-center gap-1.5 rounded-[7px] text-center text-[11px] font-semibold tabular-nums text-[#31577f] hover:bg-white/55"
                            >
                              <Clock3 className="size-3" />
                              {postingSlotLabel(slot.time)}
                            </button>
                            <div className="space-y-1.5">
                              {visibleSlotPosts.map((post) => (
                                <CalendarPost
                                  key={post.id}
                                  post={post}
                                  timeZone={calendarTimeZone}
                                  canReschedule={canReschedule}
                                  onEdit={() => onEditPost(post)}
                                  onDuplicate={() => onDuplicatePost(post)}
                                  onRetry={() => onRetryPost(post)}
                                  onDelete={() => onDeletePost(post)}
                                />
                              ))}
                              {slotPosts.length > visibleSlotPosts.length && (
                                <p className="px-1 text-center text-[9px] font-semibold text-[#31577f]/70">
                                  +{slotPosts.length - visibleSlotPosts.length} more
                                </p>
                              )}
                              <button
                                type="button"
                                onClick={() => canCreateOnDay && onCreateForDate?.(date, slot.time)}
                                className="flex min-h-8 w-full items-center justify-center rounded-[7px] border border-dashed border-[#31577f]/20 bg-white/25 px-2 text-[9px] font-semibold text-[#31577f]/65 transition-[border-color,background-color,color] duration-150 hover:border-[#31577f]/40 hover:bg-white/60 hover:text-[#31577f]"
                              >
                                {slotPosts.length ? "Drop another post" : "Drop post here"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    {(slotsExpanded || hiddenSlotCount > 0) && (
                      <button
                        type="button"
                        aria-expanded={slotsExpanded}
                        aria-label={`${slotsExpanded ? "Show fewer slots" : `Show ${hiddenSlotCount} more slots`} on ${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(date)}`}
                        onClick={() =>
                          setExpandedSlotDays((current) => {
                            const next = new Set(current);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                        className="w-full rounded-md px-1 py-1 text-center text-[9px] font-semibold text-muted-foreground transition-colors hover:bg-[#e8f2ff]/65 hover:text-[#31577f]"
                      >
                        {slotsExpanded ? "Show fewer slots" : `+${hiddenSlotCount} more slots`}
                      </button>
                    )}
                    {unslottedPosts.length > visibleUnslottedPosts.length && (
                      <p className="px-1 text-[10px] font-semibold text-muted-foreground">
                        +{unslottedPosts.length - visibleUnslottedPosts.length} more
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {!posts.length && (
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {canCreate
            ? "Tap + on any day to create and schedule a post."
            : "Scheduled and published posts will appear on this calendar."}
        </p>
      )}
    </MicroAppPanel>
  );
}

function CalendarPost({
  post,
  timeZone,
  canReschedule = false,
  onEdit,
  onDuplicate,
  onRetry,
  onDelete,
}: {
  post: SchedulerPost;
  timeZone: string;
  canReschedule?: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const date = new Date(post.scheduledAt || post.createdAt);
  const draggable = canReschedule && RESCHEDULABLE_POST_STATUSES.has(post.status);
  const editable = RESCHEDULABLE_POST_STATUSES.has(post.status);
  const deletable = post.status === "scheduled" || post.status === "failed";
  const retryable =
    canReschedule &&
    ["failed", "partially_failed", "publishing"].includes(post.status) &&
    post.targets.some((target) => target.status === "failed" && target.connectionId);
  const canDuplicate = post.targets.some((target) => target.connectionId);
  const statusColor: Record<SchedulerPost["status"], string> = {
    draft: "bg-zinc-400",
    scheduled: "bg-sky-500",
    publishing: "bg-amber-500",
    published: "bg-emerald-500",
    partially_failed: "bg-orange-500",
    failed: "bg-rose-500",
    cancelled: "bg-zinc-400",
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          title={
            draggable
              ? "Drag to reschedule or move to Drafts · Click to edit · Right-click for more actions"
              : editable
                ? "Click to edit · Right-click for more actions"
                : "Click to view post · Right-click for actions"
          }
          draggable={draggable}
          onClick={onEdit}
          onDragStart={(event) => {
            if (!draggable) {
              event.preventDefault();
              return;
            }
            startCalendarPostDrag(event, post.id);
          }}
          className={`w-full rounded-xl border border-border/70 bg-card px-2 py-2 text-left shadow-sm transition-[border-color,box-shadow,transform] duration-150 hover:border-[#31577f]/30 hover:shadow-md active:scale-[0.98] ${
            draggable ? "cursor-grab active:cursor-grabbing" : ""
          }`}
        >
          <div className="flex items-center gap-1.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
            <span
              className={`size-1.5 shrink-0 rounded-full ${statusColor[post.status]} ${
                post.status === "publishing" ? "animate-pulse motion-reduce:animate-none" : ""
              }`}
            />
            <Clock3 className="size-2.5 shrink-0" />
            <span className="whitespace-nowrap">
              {new Intl.DateTimeFormat(undefined, {
                hour: "numeric",
                minute: "2-digit",
                timeZone,
              }).format(date)}
            </span>
          </div>
          <p className="mt-1 line-clamp-2 text-[10px] font-medium leading-4">
            {post.title || post.body || "Media post"}
          </p>
          {post.targets.length > 0 && (
            <span className="mt-1 flex flex-wrap items-center gap-1 text-muted-foreground">
              {post.targets.map((target) => {
                const Icon = PROVIDER_ICONS[target.provider];
                return (
                  <span
                    key={target.id}
                    role="img"
                    aria-label={SOCIAL_PROVIDER_DEFINITIONS[target.provider].name}
                    className="inline-flex size-3.5 shrink-0 items-center justify-center"
                  >
                    <Icon className="size-3.5" />
                  </span>
                );
              })}
            </span>
          )}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44 rounded-xl border-black/[0.08] p-1.5 shadow-xl">
        {editable && (
          <ContextMenuItem onSelect={onEdit} className="gap-2 rounded-lg px-2.5 py-2">
            <Pencil className="size-3.5" /> Edit post
          </ContextMenuItem>
        )}
        {canDuplicate && (
          <ContextMenuItem onSelect={onDuplicate} className="gap-2 rounded-lg px-2.5 py-2">
            <Repeat2 className="size-3.5" /> Duplicate
          </ContextMenuItem>
        )}
        {retryable && (
          <ContextMenuItem onSelect={onRetry} className="gap-2 rounded-lg px-2.5 py-2">
            <RefreshCw className="size-3.5" /> Retry failed destinations
          </ContextMenuItem>
        )}
        {deletable && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={onDelete}
              className="gap-2 rounded-lg px-2.5 py-2 text-rose-600 focus:bg-rose-50 focus:text-rose-700"
            >
              <Trash2 className="size-3.5" /> Delete
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function scheduledAtForDroppedPost(
  post: SchedulerPost,
  date: Date,
  timeZone: string,
  slotTime?: string,
) {
  const time =
    slotTime ||
    (post.scheduledAt
      ? isoToZonedDateTimeInput(post.scheduledAt, timeZone).slice(11, 16)
      : "12:00");
  return zonedDateTimeInputToIso(`${socialCalendarDateKey(date)}T${time}`, timeZone);
}

function ProviderComposeCard({
  provider,
  title,
  hint,
  children,
}: {
  provider: SocialProvider;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  const Icon = PROVIDER_ICONS[provider];
  return (
    <section className={`${micro.soft} p-4 sm:p-5`}>
      <div className="flex items-start gap-3">
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-2xl bg-white shadow-sm"
          style={{ color: SOCIAL_PROVIDER_DEFINITIONS[provider].color }}
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">{title}</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function timelineFrameTimestamps(durationMs: number, count = 8) {
  if (durationMs <= 0 || count <= 1) return [];
  const maxMs = durationMs - 1;
  return Array.from({ length: count }, (_, index) => Math.round((maxMs * index) / (count - 1)));
}

// eslint-disable-next-line react-refresh/only-export-components -- browser-frame capture is tested with this route UI
export async function captureVideoFrame(video: HTMLVideoElement, timestampMs: number) {
  if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) {
    throw new Error("This video frame is not ready yet.");
  }
  const targetSeconds = Math.min(video.duration, Math.max(0, timestampMs / 1_000));
  if (video.seeking || Math.abs(video.currentTime - targetSeconds) > 0.001) {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error("This video frame took too long to load."));
      }, 5_000);
      const cleanup = () => {
        window.clearTimeout(timeout);
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("error", onError);
      };
      const onSeeked = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("This video frame could not be loaded."));
      };
      video.addEventListener("seeked", onSeeked, { once: true });
      video.addEventListener("error", onError, { once: true });
      if (Math.abs(video.currentTime - targetSeconds) > 0.001) video.currentTime = targetSeconds;
    });
  }

  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not capture the video frame.");
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error("Could not create the thumbnail."))),
      "image/jpeg",
      0.9,
    ),
  );
  return new File([blob], `video-thumbnail-${Math.round(timestampMs)}.jpg`, {
    type: "image/jpeg",
  });
}

export function VideoCoverFramePicker({
  video,
  timestampMs,
  onChange,
  onSelectFrame,
  image,
  aspect = "portrait",
  uploading = false,
  onPick,
  onRemove,
  hint,
}: {
  video: SchedulerMedia;
  timestampMs: number;
  onChange: (ms: number) => void;
  onSelectFrame?: (video: HTMLVideoElement, timestampMs: number) => void;
  image?: SchedulerMedia | null;
  aspect?: "video" | "portrait";
  uploading?: boolean;
  onPick?: () => void;
  onRemove?: () => void;
  hint?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const selectedMsRef = useRef(timestampMs);
  const [durationMs, setDurationMs] = useState(0);
  const [timelineFrames, setTimelineFrames] = useState<string[]>([]);

  function syncFrame(ms: number) {
    const el = ref.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    el.currentTime = Math.min(el.duration, Math.max(0, ms / 1_000));
  }

  useEffect(() => {
    setDurationMs(0);
    setTimelineFrames([]);
  }, [video.url]);

  useEffect(() => {
    if (!durationMs) return;
    const timestamps = timelineFrameTimestamps(durationMs);
    const thumbnailVideo = document.createElement("video");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return;
    thumbnailVideo.crossOrigin = "anonymous";
    thumbnailVideo.muted = true;
    thumbnailVideo.playsInline = true;
    thumbnailVideo.preload = "auto";
    let index = 0;
    let cancelled = false;

    const capture = () => {
      if (cancelled || index >= timestamps.length) return;
      try {
        canvas.width = 120;
        canvas.height = Math.max(
          1,
          Math.round((120 * thumbnailVideo.videoHeight) / thumbnailVideo.videoWidth),
        );
        context.drawImage(thumbnailVideo, 0, 0, canvas.width, canvas.height);
        const frame = canvas.toDataURL("image/jpeg", 0.65);
        const frameIndex = index;
        setTimelineFrames((current) => {
          const next = [...current];
          next[frameIndex] = frame;
          return next;
        });
        index++;
        if (index < timestamps.length) thumbnailVideo.currentTime = timestamps[index] / 1_000;
      } catch {
        // The timeline remains draggable even if a preview frame cannot be decoded.
      }
    };
    thumbnailVideo.addEventListener("loadeddata", capture, { once: true });
    thumbnailVideo.addEventListener("seeked", capture);
    thumbnailVideo.src = video.url;
    return () => {
      cancelled = true;
      thumbnailVideo.removeEventListener("loadeddata", capture);
      thumbnailVideo.removeEventListener("seeked", capture);
      thumbnailVideo.removeAttribute("src");
    };
  }, [durationMs, video.url]);

  const maxMs = Math.max(0, durationMs - 1);
  const valueMs = durationMs ? clampTikTokCoverTimestampMs(timestampMs, durationMs) : 0;
  const frameTimestamps = timelineFrameTimestamps(durationMs);

  function chooseFrame(ms: number) {
    const clamped = Math.min(maxMs, Math.max(0, Math.round(ms)));
    selectedMsRef.current = clamped;
    onChange(clamped);
    syncFrame(clamped);
  }

  function scrubAt(clientX: number) {
    const bounds = stripRef.current?.getBoundingClientRect();
    if (!bounds?.width || !durationMs) return;
    chooseFrame(((clientX - bounds.left) / bounds.width) * maxMs);
  }

  function finishScrub() {
    if (ref.current && durationMs) onSelectFrame?.(ref.current, selectedMsRef.current);
  }

  return (
    <div>
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <Film className="size-3.5" />
        Thumbnail frame
      </span>
      <div
        className={`${micro.soft} relative mx-auto mt-2 overflow-hidden bg-black ${aspect === "video" ? "aspect-video max-w-md" : "aspect-[9/16] max-h-72"}`}
      >
        <video
          ref={ref}
          src={video.url}
          aria-label="Selected thumbnail frame"
          crossOrigin="anonymous"
          muted
          playsInline
          preload="auto"
          className="size-full object-contain"
          onLoadedMetadata={(event) => {
            const duration = event.currentTarget.duration;
            if (!Number.isFinite(duration) || duration <= 0) return;
            const nextDurationMs = Math.floor(duration * 1_000);
            setDurationMs(nextDurationMs);
            const clamped = clampTikTokCoverTimestampMs(timestampMs, nextDurationMs);
            if (clamped !== timestampMs) onChange(clamped);
            syncFrame(clamped);
          }}
        />
        {image && (
          <DecodedImage
            src={image.url}
            alt="Selected cover image"
            className="absolute inset-0 size-full object-contain"
          />
        )}
        {image && onRemove && (
          <button
            type="button"
            aria-label="Remove thumbnail"
            onClick={onRemove}
            className="absolute right-2 top-2 inline-flex size-8 items-center justify-center rounded-full bg-black/65 text-white"
          >
            <X className="size-4" />
          </button>
        )}
      </div>
      {frameTimestamps.length > 0 && (
        <div
          ref={stripRef}
          role="slider"
          tabIndex={0}
          aria-label="Thumbnail frame position"
          aria-valuemin={0}
          aria-valuemax={maxMs}
          aria-valuenow={valueMs}
          aria-valuetext={`${(valueMs / 1_000).toFixed(1)} seconds`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            onRemove?.();
            scrubAt(event.clientX);
          }}
          onPointerMove={(event) => {
            if (event.buttons & 1) scrubAt(event.clientX);
          }}
          onPointerUp={(event) => {
            scrubAt(event.clientX);
            finishScrub();
            event.currentTarget.releasePointerCapture?.(event.pointerId);
          }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 1_000 : 100;
            const next =
              event.key === "ArrowRight" || event.key === "ArrowUp"
                ? valueMs + step
                : event.key === "ArrowLeft" || event.key === "ArrowDown"
                  ? valueMs - step
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? maxMs
                      : null;
            if (next === null) return;
            event.preventDefault();
            onRemove?.();
            chooseFrame(next);
            if (ref.current) onSelectFrame?.(ref.current, selectedMsRef.current);
          }}
          className="relative mt-3 flex h-16 touch-none select-none gap-0.5 overflow-hidden rounded-xl bg-black p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[#3478f6] sm:h-20"
        >
          {frameTimestamps.map((frameMs, index) => {
            return (
              <div
                key={frameMs}
                aria-hidden="true"
                className="min-w-0 flex-1 overflow-hidden rounded-sm opacity-75"
              >
                {timelineFrames[index] && (
                  <img src={timelineFrames[index]} alt="" className="size-full object-cover" />
                )}
              </div>
            );
          })}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-1 -translate-x-1/2 rounded-full bg-[#3478f6] shadow-[0_0_0_2px_white]"
            style={{ left: `${(valueMs / maxMs) * 100}%` }}
          />
        </div>
      )}
      {onPick && (
        <button
          type="button"
          onClick={onPick}
          disabled={uploading}
          className={`${micro.btnSoft} mt-3 w-full disabled:opacity-50`}
        >
          {uploading ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <ImagePlus className="size-4" />
          )}
          {uploading ? "Preparing…" : "Add from camera roll"}
        </button>
      )}
      {hint && <p className="mt-2 text-[11px] leading-4 text-muted-foreground">{hint}</p>}
      <p className="mt-1 text-[11px] text-muted-foreground">
        Frame at {(valueMs / 1_000).toFixed(1)}s
      </p>
    </div>
  );
}

function AccountChip({
  connection,
  selected,
  onToggle,
}: {
  connection: SchedulerConnection;
  selected: boolean;
  onToggle: () => void;
}) {
  const Icon = PROVIDER_ICONS[connection.provider];
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={!connection.canPublish && !selected}
      title={
        connection.publishBlockReason ||
        `${SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name}: ${connection.displayName}`
      }
      data-hover-guide={
        connection.publishBlockReason ||
        `${SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name}: ${connection.displayName}`
      }
      aria-label={`${SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name}: ${connection.displayName}`}
      aria-pressed={selected}
      className={`relative inline-flex size-10 shrink-0 items-center justify-center rounded-full ring-2 transition disabled:cursor-not-allowed disabled:opacity-55 ${selected ? ACTIVE_PLATFORM_COLORS[connection.provider] : "bg-white text-[#17213a] ring-black/[0.08] hover:bg-[#f2f5fb]"}`}
    >
      <PreviewAvatar connection={connection} className="!size-9" />
      <span className="absolute -bottom-1 -right-1 rounded-full bg-white p-1 ring-1 ring-border">
        <Icon className="size-3" />
      </span>
    </button>
  );
}

function SelectedAccountTab({
  connection,
  active,
  hasError,
  onClick,
}: {
  connection: SchedulerConnection;
  active: boolean;
  hasError: boolean;
  onClick: () => void;
}) {
  const Icon = PROVIDER_ICONS[connection.provider];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={`Edit ${SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name}: ${connection.displayName}`}
      title={`Edit ${SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name}: ${connection.displayName}`}
      data-hover-guide={`Edit ${SOCIAL_PROVIDER_DEFINITIONS[connection.provider].name}: ${connection.displayName}`}
      className={`inline-flex shrink-0 items-center gap-2 rounded-t-lg border-b-2 px-2.5 py-2 text-xs font-medium ${active ? "border-[#3478f6] text-[#17213a]" : "border-transparent text-muted-foreground hover:text-[#17213a]"}`}
    >
      <Icon className="size-4" />
      <span>@{connection.handle.replace(/^@/, "")}</span>
      {hasError && <span className="size-1.5 rounded-full bg-rose-500" aria-hidden="true" />}
    </button>
  );
}

function publishedPostHref(target: Pick<SchedulerTarget, "status" | "remotePostUrl">) {
  if (target.status !== "published" || !target.remotePostUrl) return null;
  try {
    const url = new URL(target.remotePostUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function PublishedPostDetails({
  post,
  timeZone,
  canReuse,
  onReuse,
}: {
  post: SchedulerPost;
  timeZone: string;
  canReuse: boolean;
  onReuse: () => void;
}) {
  const targets = post.targets.length ? post.targets : [null];
  return (
    <div className="space-y-5">
      {post.title && <h3 className="text-lg font-semibold">{post.title}</h3>}
      {targets.map((target) => {
        const settings = target?.providerSettings || {};
        const body = typeof settings.bodyOverride === "string" ? settings.bodyOverride : post.body;
        const title = typeof settings.titleOverride === "string" ? settings.titleOverride : null;
        const href = target ? publishedPostHref(target) : null;
        const timestamp = target?.publishedAt || post.scheduledAt || post.createdAt;
        return (
          <section
            key={target?.id || post.id}
            className="space-y-3 rounded-2xl border border-border p-4"
          >
            {target && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
                <span>
                  {SOCIAL_PROVIDER_DEFINITIONS[target.provider].name}
                  {target.accountHandle ? ` · @${target.accountHandle.replace(/^@/, "")}` : ""}
                </span>
                <span className="text-xs capitalize text-muted-foreground">
                  {target.status.replaceAll("_", " ")}
                </span>
              </div>
            )}
            <time dateTime={timestamp} className="block text-xs text-muted-foreground">
              {new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone,
              }).format(new Date(timestamp))}{" "}
              · {timeZone}
            </time>
            {title && <h4 className="font-semibold">{title}</h4>}
            <p className="whitespace-pre-wrap break-words text-sm leading-6">{body}</p>
            {post.media.map((item) => (
              <div key={item.key}>
                {item.mimeType.startsWith("video/") ? (
                  <video src={item.url} controls className="max-h-96 w-full rounded-xl" />
                ) : item.mimeType.startsWith("image/") ? (
                  <DecodedImage
                    src={item.url}
                    alt={item.name}
                    className="max-h-96 w-full rounded-xl object-contain"
                  />
                ) : (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm underline"
                  >
                    {item.name}
                  </a>
                )}
              </div>
            ))}
            <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
              {target?.likes != null && (
                <span>{ENGAGEMENT_NUMBER_FORMATTER.format(target.likes)} likes</span>
              )}
              {target?.comments != null && (
                <span>{ENGAGEMENT_NUMBER_FORMATTER.format(target.comments)} comments</span>
              )}
              {target?.likes == null && target?.comments == null && (
                <span>Stats unavailable for this destination.</span>
              )}
            </div>
            {target?.errorMessage && <p className="text-sm text-rose-700">{target.errorMessage}</p>}
            {href && (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex text-sm font-semibold text-primary underline"
              >
                View live post
              </a>
            )}
          </section>
        );
      })}
      {canReuse && (
        <button type="button" className={`${micro.btnPrimary} w-full`} onClick={onReuse}>
          <Repeat2 className="size-4" /> Reuse post
        </button>
      )}
    </div>
  );
}

function PostRow({
  post,
  timeZone,
  canEdit = true,
  canDrag = false,
  onEdit,
  onCancel,
  onDuplicate,
  onRetry,
  retryPending = false,
  onDelete,
}: {
  post: SchedulerPost;
  timeZone: string;
  canEdit?: boolean;
  canDrag?: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onDuplicate: () => void;
  onRetry: () => void;
  retryPending?: boolean;
  onDelete: () => void;
}) {
  const cancellable = ["scheduled", "partially_failed"].includes(post.status);
  const deletable = ["draft", "cancelled", "failed"].includes(post.status);
  const retryable =
    canEdit &&
    ["failed", "partially_failed", "publishing"].includes(post.status) &&
    post.targets.some((target) => target.status === "failed" && target.connectionId);
  const canDuplicate = post.targets.some((target) => target.connectionId);
  const media = post.media[0];
  const publishedAt = post.targets
    .flatMap((target) => (target.publishedAt ? [target.publishedAt] : []))
    .sort()[0];
  const timestamp =
    post.status === "published" || post.status === "partially_failed"
      ? publishedAt || post.scheduledAt || post.createdAt
      : post.scheduledAt || post.createdAt;
  const { likes, comments } = schedulerPostEngagement(post.targets);
  const statusStyles: Record<SchedulerPost["status"], string> = {
    draft: "bg-zinc-400",
    scheduled: "bg-sky-500",
    publishing: "bg-amber-500",
    published: "bg-emerald-500",
    partially_failed: "bg-orange-500",
    failed: "bg-rose-500",
    cancelled: "bg-zinc-400",
  };
  return (
    <article
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest("button, a, input, video")) onEdit();
      }}
      draggable={canDrag}
      title={canDrag ? "Drag to a calendar slot to schedule" : undefined}
      onDragStart={(event) => {
        if (!canDrag) return;
        startCalendarPostDrag(event, post.id);
      }}
      className={`rounded-[20px] border border-black/[0.06] bg-white p-4 shadow-[0_1px_2px_rgba(23,33,58,.04)] transition-shadow hover:shadow-[0_10px_30px_-20px_rgba(23,33,58,.35)] sm:p-5 ${canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
    >
      <div className="flex items-start gap-3.5 sm:gap-4">
        {media ? (
          <div className="size-16 shrink-0 overflow-hidden rounded-2xl bg-[#eef2f8] ring-1 ring-black/[0.05] sm:size-[72px]">
            {media.mimeType.startsWith("video/") ? (
              <video src={media.url} muted draggable={false} className="size-full object-cover" />
            ) : (
              <DecodedImage
                src={media.url}
                alt=""
                loading="lazy"
                draggable={false}
                className="size-full object-cover"
              />
            )}
          </div>
        ) : (
          <div
            title="Text post"
            role="img"
            aria-label="Text post"
            className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-[#eef2f8] font-ui-display text-xl font-semibold tracking-tight text-[#31577f] ring-1 ring-[#31577f]/10 sm:size-[72px]"
          >
            Aa
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="flex flex-wrap gap-1.5" role="group" aria-label="Post destinations">
              {post.targets.map((target) => {
                const Icon = PROVIDER_ICONS[target.provider];
                const providerName = SOCIAL_PROVIDER_DEFINITIONS[target.provider].name;
                const account = target.accountHandle
                  ? `@${target.accountHandle.replace(/^@/, "")}`
                  : target.accountDisplayName?.trim();
                const destination = account ? `${providerName} ${account}` : providerName;
                const isPublished = post.status !== "draft" && target.status === "published";
                const href = isPublished ? publishedPostHref(target) : null;
                const badgeClass = `inline-flex size-4 shrink-0 items-center justify-center rounded-[5px] ring-1 ring-inset sm:size-[18px] ${
                  isPublished
                    ? ACTIVE_PLATFORM_COLORS[target.provider]
                    : "bg-[#eef2f8] text-[#8793a5] ring-[#dce4ef]"
                }`;
                return href ? (
                  <a
                    key={target.id}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`View published ${destination} post`}
                    title={`View published ${destination} post`}
                    className={`${badgeClass} transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3478f6] focus-visible:ring-offset-2`}
                  >
                    <Icon className="size-2.5 sm:size-3" />
                  </a>
                ) : (
                  <span
                    key={target.id}
                    role="img"
                    aria-label={`${isPublished ? "Published" : post.status === "draft" ? "Draft" : target.status.replace("_", " ")} ${destination}${isPublished ? "; link unavailable" : ""}`}
                    title={`${isPublished ? "Published" : post.status === "draft" ? "Draft" : target.status.replace("_", " ")} ${destination}${isPublished ? " · link unavailable" : ""}`}
                    className={badgeClass}
                  >
                    <Icon className="size-2.5 sm:size-3" />
                  </span>
                );
              })}
            </span>
            {post.status === "published" && post.targets.length === 0 && (
              <span className="text-xs text-muted-foreground">
                Earlier platform links unavailable
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onEdit}
            aria-label={`View post: ${post.title || post.body || "Media post"}`}
            className="block w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {post.title && (
              <h3 className="mt-2 line-clamp-1 text-sm font-semibold">{post.title}</h3>
            )}
            <p
              className={`${post.title ? "mt-0.5 text-muted-foreground" : "mt-2 font-medium"} line-clamp-2 text-sm leading-5`}
            >
              {post.body || (media ? "Media post" : "Untitled post")}
            </p>
          </button>
          {post.status === "draft" && post.automationNote && (
            <p className="mt-2 text-xs leading-5 text-amber-700">{post.automationNote}</p>
          )}
          {post.status === "draft" && <DraftReviewNotice notes={post.reviewNotes || []} />}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 capitalize">
              <span
                className={`size-1.5 rounded-full ${statusStyles[post.status]} ${post.status === "publishing" ? "animate-pulse motion-reduce:animate-none" : ""}`}
              />
              {post.status.replace("_", " ")}
            </span>
            <time dateTime={timestamp}>
              {new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone,
              }).format(new Date(timestamp))}
            </time>
            {likes !== null && (
              <span
                className="inline-flex items-center gap-1"
                title="Likes across destinations"
                aria-label={`${likes} likes`}
              >
                <ThumbsUp className="size-3.5" />
                {ENGAGEMENT_NUMBER_FORMATTER.format(likes)}
              </span>
            )}
            {comments !== null && (
              <span
                className="inline-flex items-center gap-1"
                title="Comments across destinations"
                aria-label={`${comments} comments`}
              >
                <MessageCircle className="size-3.5" />
                {ENGAGEMENT_NUMBER_FORMATTER.format(comments)}
              </span>
            )}
          </div>
          {post.targets
            .filter((target) => target.repost || target.providerSettings?.autoRepost)
            .map((target) => {
              const repost = target.repost;
              const state = repost
                ? repost.status === "removed"
                  ? "Repost removed"
                  : repost.status === "complete"
                    ? "Reposted"
                    : repost.status === "reposted" ||
                        repost.status.startsWith("remove_") ||
                        repost.status === "removing"
                      ? "Reposted · removal scheduled"
                      : repost.status === "failed" || repost.status === "outcome_unknown"
                        ? "Repost needs attention"
                        : "Repost scheduled"
                : "Repost set for after publishing";
              return (
                <p key={`${target.id}-repost`} className="mt-1 text-xs text-muted-foreground">
                  {SOCIAL_PROVIDER_DEFINITIONS[target.provider].name}: {state}
                  {repost?.errorMessage ? `: ${repost.errorMessage}` : ""}
                </p>
              );
            })}
        </div>
        <div className="flex shrink-0 gap-0.5">
          {canEdit && RESCHEDULABLE_POST_STATUSES.has(post.status) && (
            <button
              type="button"
              onClick={onEdit}
              aria-label={post.status === "draft" ? "Edit draft" : "Edit post"}
              className="inline-flex size-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Pencil className="size-3.5" />
            </button>
          )}
          {canEdit && canDuplicate && post.status !== "published" && (
            <button
              type="button"
              onClick={onDuplicate}
              aria-label="Duplicate post"
              className="inline-flex size-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Repeat2 className="size-3.5" />
            </button>
          )}
          {canEdit && cancellable && (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancel schedule"
              className="inline-flex size-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
          {deletable && (
            <button
              type="button"
              onClick={onDelete}
              aria-label="Delete post"
              className="inline-flex size-8 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600"
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      </div>
      {post.targets.some((target) => ["failed", "outcome_unknown"].includes(target.status)) && (
        <div className="mt-3 space-y-2">
          {post.targets
            .filter((target) => ["failed", "outcome_unknown"].includes(target.status))
            .map((target) => (
              <p
                key={`${target.id}-error`}
                className="rounded-2xl bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-700 dark:text-rose-300"
              >
                {SOCIAL_PROVIDER_DEFINITIONS[target.provider].name}:{" "}
                {target.errorMessage ||
                  (target.status === "outcome_unknown"
                    ? "Publication is unconfirmed. Check your profile before creating another post to avoid duplicates."
                    : "This destination could not publish. Retry it below.")}
              </p>
            ))}
        </div>
      )}
      {retryable && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retryPending}
          aria-busy={retryPending}
          className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-xl bg-[#e8f2ff] px-3 text-xs font-semibold text-[#31577f] transition-colors hover:bg-accent disabled:cursor-wait disabled:opacity-50"
        >
          {retryPending ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          Retry failed destinations
        </button>
      )}
    </article>
  );
}

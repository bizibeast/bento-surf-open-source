import { youtubeSettingsError, youtubeUploadSettingsSchema } from "./youtube-settings";
import {
  xThreadRepliesSchema,
  linkedInFirstCommentSchema,
  xThreadError,
  linkedInFirstCommentError,
} from "./scheduler-follow-ups";
import { scheduledPostAutoDmSchemas } from "./scheduled-post-auto-dm";
import { z } from "zod";
import { socialMediaSizeError } from "./social-media-limits";
import { normalizeDashes } from "./text/dashes";
import {
  SOCIAL_IMAGE_OPTIMIZATION_MAX_BYTES,
  INSTAGRAM_CAROUSEL_MAX_ITEMS,
  THREADS_CAROUSEL_MAX_ITEMS,
  TIKTOK_IMAGE_MAX_COUNT,
  LINKEDIN_IMAGE_MAX_COUNT,
  X_IMAGE_MAX_COUNT,
} from "./social-provider-media";
import { isoToZonedDateTimeInput, zonedDateTimeInputToIso } from "./local-datetime";
import { isValidTimeZone } from "./timezones";
import { validSocialMentions } from "./social-mentions";
import { xCommunityDraftSchema, xCommunityError } from "./x-community";
import {
  X_LONG_POST_LIMIT,
  X_STANDARD_POST_LIMIT,
  xPostTextLength,
  xArticleDocument,
  xArticleDocumentError,
  xArticlePlainText,
  type XAccountCapabilities,
} from "./x-account";

export const SOCIAL_PROVIDERS = [
  "instagram",
  "facebook",
  "threads",
  "tiktok",
  "linkedin",
  "twitter",
  "youtube",
  "reddit",
] as const;

export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

// Request ceiling; each selected destination still applies its own media limits.
export const SCHEDULER_MAX_MEDIA = TIKTOK_IMAGE_MAX_COUNT;

/** Providers kept in code but not offered in Connect UI until external access is approved. */
export const HIDDEN_SOCIAL_PROVIDERS = ["reddit"] as const satisfies readonly SocialProvider[];

export function isPublicSocialProvider(provider: string): provider is SocialProvider {
  return (
    (SOCIAL_PROVIDERS as readonly string[]).includes(provider) &&
    !(HIDDEN_SOCIAL_PROVIDERS as readonly string[]).includes(provider)
  );
}

export const PUBLIC_SOCIAL_PROVIDERS = SOCIAL_PROVIDERS.filter(isPublicSocialProvider);
export type SocialPostStatus =
  "draft" | "scheduled" | "publishing" | "published" | "partially_failed" | "failed" | "cancelled";

export type SchedulerMedia = {
  key: string;
  url: string;
  name: string;
  mimeType: string;
  size: number;
};

export type SchedulerConnection = {
  id: string;
  provider: SocialProvider;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  status: "active" | "expired" | "revoked" | "error";
  connectedAt: string;
  canPublish: boolean;
  canFirstComment?: boolean;
  publishBlockReason: string | null;
  autoDmBlockReason?: string | null;
  xCapabilities?: XAccountCapabilities | null;
};

export const INSTAGRAM_CONTENT_PUBLISH_SCOPE = "instagram_business_content_publish";

/** Webhook health applies only to Auto DM providers, not LinkedIn/TikTok posting. */
export function socialConnectionHealth(connection: {
  provider: string;
  status: string;
  reauth_required?: boolean | null;
  connection_health?: string | null;
}) {
  if (connection.status !== "active" || connection.reauth_required) return "action_required";
  return ["instagram", "facebook", "twitter"].includes(connection.provider)
    ? connection.connection_health || "verifying"
    : "healthy";
}

export function socialConnectionCanPublish(
  provider: SocialProvider,
  scopes: readonly string[] | null | undefined,
  status: SchedulerConnection["status"],
  reauthRequired: boolean,
) {
  return (
    status === "active" &&
    !reauthRequired &&
    (provider !== "instagram" || Boolean(scopes?.includes(INSTAGRAM_CONTENT_PUBLISH_SCOPE)))
  );
}

const MAX_SOCIAL_RETRY_DELAY_SECONDS = 6 * 60 * 60;

export function parseRetryAfterSeconds(value: string | null, nowMs = Date.now()) {
  if (!value) return null;
  const numericValue = Number(value);
  if (Number.isFinite(numericValue) && numericValue >= 0) {
    return Math.min(MAX_SOCIAL_RETRY_DELAY_SECONDS, Math.ceil(numericValue));
  }
  const retryAt = Date.parse(value);
  if (!Number.isFinite(retryAt)) return null;
  return Math.min(
    MAX_SOCIAL_RETRY_DELAY_SECONDS,
    Math.max(0, Math.ceil((retryAt - nowMs) / 1_000)),
  );
}

export function socialRetryDelaySeconds(
  attempt: number,
  retryAfterSeconds: number | null = null,
  random: () => number = Math.random,
) {
  const exponentialDelay = Math.min(
    MAX_SOCIAL_RETRY_DELAY_SECONDS,
    30 * 2 ** Math.max(0, attempt - 1),
  );
  const boundedRandom = Math.max(0, Math.min(1, random()));
  const jitteredDelay = Math.ceil(exponentialDelay / 2 + (exponentialDelay / 2) * boundedRandom);
  return Math.min(MAX_SOCIAL_RETRY_DELAY_SECONDS, Math.max(jitteredDelay, retryAfterSeconds || 0));
}

export type SchedulerTarget = {
  id: string;
  connectionId: string | null;
  accountHandle?: string | null;
  accountDisplayName?: string | null;
  provider: SocialProvider;
  status:
    | "pending"
    | "queued"
    | "publishing"
    | "processing"
    | "published"
    | "retrying"
    | "failed"
    | "cancelled"
    | "outcome_unknown";
  remotePostUrl: string | null;
  errorMessage: string | null;
  publishedAt: string | null;
  nextAttemptAt?: string | null;
  likes?: number | null;
  comments?: number | null;
  providerSettings?: Record<string, unknown>;
  repost?: {
    status: string;
    repostDueAt: string;
    removeDueAt: string | null;
    repostedAt: string | null;
    removedAt: string | null;
    errorMessage: string | null;
  } | null;
};

export const MAX_SOCIAL_PROFILES_PER_PROVIDER = 1;

export function socialAccountsWithinLimit<T extends { id: string }>(
  existingProviderUserIds: readonly string[],
  accounts: readonly T[],
) {
  const selected: T[] = [];
  void existingProviderUserIds;

  for (const account of accounts) {
    if (selected.some((candidate) => candidate.id === account.id)) continue;
    selected.push(account);
    if (selected.length === MAX_SOCIAL_PROFILES_PER_PROVIDER) break;
  }
  return selected;
}

export function socialCalendarDates(cursor: Date, view: "week" | "month") {
  const start = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
  if (view === "month") start.setDate(1);
  const mondayOffset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - mondayOffset);

  const count = view === "week" ? 7 : 42;
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

export function socialCalendarDateKey(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

function localDateTimeValue(date: Date) {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

export function minimumScheduleTime(now = new Date()) {
  const date = new Date(now.getTime() + 60_000);
  date.setSeconds(0, 0);
  return localDateTimeValue(date);
}

export function defaultScheduleTime(now = new Date()) {
  const date = new Date(now.getTime() + 30 * 60_000);
  date.setSeconds(0, 0);
  return localDateTimeValue(date);
}

/** Calendar dates are local Date carriers for a wall-clock date, not publishing instants. */
export function socialCalendarToday(timeZone: string, now = new Date()) {
  return new Date(`${isoToZonedDateTimeInput(now.toISOString(), timeZone).slice(0, 10)}T12:00:00`);
}

/** Prefill a calendar day using the selected timezone for today and past-day checks. */
export function scheduleTimeForDate(date: Date, now = new Date(), timeZone?: string) {
  if (timeZone) {
    const todayKey = socialCalendarDateKey(socialCalendarToday(timeZone, now));
    const dayKey = socialCalendarDateKey(date);
    if (dayKey <= todayKey)
      return isoToZonedDateTimeInput(
        new Date(now.getTime() + (dayKey === todayKey ? 30 : 1) * 60_000).toISOString(),
        timeZone,
      );
    return `${socialCalendarDateKey(date)}T12:00`;
  }
  if (socialCalendarDateKey(date) === socialCalendarDateKey(now)) return defaultScheduleTime(now);
  const next = new Date(date);
  next.setHours(12, 0, 0, 0);
  if (next.getTime() < now.getTime() + 60_000) return minimumScheduleTime(now);
  return localDateTimeValue(next);
}

export function isSchedulableCalendarDay(date: Date, now = new Date(), timeZone?: string) {
  return (
    socialCalendarDateKey(date) >=
    socialCalendarDateKey(timeZone ? socialCalendarToday(timeZone, now) : now)
  );
}

export type PostingSlot = { day: number; time: string };
export type PostingSchedule = {
  timezone: string;
  slots: PostingSlot[];
  naturalOffset: boolean;
};

/** Place a naturally shifted post in the nearest recurring slot, keeping its real timestamp. */
export function matchingPostingSlot(scheduledAt: string, schedule: PostingSchedule) {
  const timestamp = new Date(scheduledAt).getTime();
  if (!Number.isFinite(timestamp) || !schedule.slots.length) return null;
  const minute = Math.floor(timestamp / 60_000) * 60_000;
  const slots = new Set(schedule.slots.map((slot) => `${slot.day}:${slot.time}`));
  const tolerance = schedule.naturalOffset ? 4 : 0;

  // Search instants rather than wall-clock minutes so offsets across midnight
  // and daylight-saving transitions still belong to the correct slot/day.
  // Exact matches win; equally close slots resolve to the earlier one.
  for (let distance = 0; distance <= tolerance; distance += 1) {
    for (const offset of distance ? [-distance, distance] : [0]) {
      const local = isoToZonedDateTimeInput(
        new Date(minute + offset * 60_000).toISOString(),
        schedule.timezone,
      );
      if (!local) return null;
      const date = local.slice(0, 10);
      const time = local.slice(11, 16);
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      if (slots.has(`${weekday}:${time}`)) return { date, time };
    }
  }
  return null;
}

export const postingScheduleSchema = z
  .object({
    timezone: z.string().min(1).max(100).refine(isValidTimeZone, "Choose a valid timezone."),
    slots: z
      .array(
        z.object({
          day: z.number().int().min(0).max(6),
          time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Choose a valid posting time."),
        }),
      )
      .max(70),
    naturalOffset: z.boolean().default(false),
  })
  .superRefine((value, context) => {
    const keys = value.slots.map((slot) => `${slot.day}:${slot.time}`);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Posting slots must be unique." });
    }
  });

function dateKeyInTimeZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value || "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function nextPostingSlot(
  slots: readonly PostingSlot[],
  timeZone: string,
  now = new Date(),
  occupied: readonly string[] = [],
  offsetMinutes = 0,
) {
  if (!slots.length || !isValidTimeZone(timeZone)) return null;
  const occupiedMinutes = new Set(
    occupied.map((value) => new Date(value).toISOString().slice(0, 16)),
  );
  const firstLocalDay = new Date(`${dateKeyInTimeZone(now, timeZone)}T12:00:00Z`);
  const boundedOffset = Math.max(-4, Math.min(4, Math.round(offsetMinutes)));

  for (let dayOffset = 0; dayOffset < 15; dayOffset += 1) {
    const localDay = new Date(firstLocalDay);
    localDay.setUTCDate(firstLocalDay.getUTCDate() + dayOffset);
    const date = localDay.toISOString().slice(0, 10);
    const weekday = localDay.getUTCDay();
    const daySlots = slots
      .filter((slot) => slot.day === weekday)
      .sort((left, right) => left.time.localeCompare(right.time));

    for (const slot of daySlots) {
      const iso = zonedDateTimeInputToIso(`${date}T${slot.time}`, timeZone);
      if (!iso) continue;
      const candidate = new Date(new Date(iso).getTime() + boundedOffset * 60_000);
      if (candidate.getTime() <= now.getTime() + 60_000) continue;
      if (occupiedMinutes.has(candidate.toISOString().slice(0, 16))) continue;
      return candidate.toISOString();
    }
  }
  return null;
}

const ACTIVE_SOCIAL_TARGET_STATUSES = new Set<SchedulerTarget["status"]>([
  "pending",
  "queued",
  "publishing",
  "processing",
  "retrying",
  "outcome_unknown",
]);

export type SchedulerOperationsSummary = {
  totalTargets: number;
  publishedTargets: number;
  failedTargets: number;
  activeTargets: number;
  cancelledTargets: number;
  successRate: number | null;
  providers: Array<{
    provider: SocialProvider;
    total: number;
    published: number;
    failed: number;
    active: number;
    cancelled: number;
    successRate: number | null;
  }>;
};

function deliverySuccessRate(published: number, failed: number) {
  const completed = published + failed;
  return completed ? Math.round((published / completed) * 100) : null;
}

export function summarizeSchedulerOperations(
  posts: readonly Pick<SchedulerPost, "targets">[],
): SchedulerOperationsSummary {
  const providers = SOCIAL_PROVIDERS.map((provider) => {
    const targets = posts.flatMap((post) =>
      post.targets.filter((target) => target.provider === provider),
    );
    const published = targets.filter((target) => target.status === "published").length;
    const failed = targets.filter((target) => target.status === "failed").length;
    const active = targets.filter((target) =>
      ACTIVE_SOCIAL_TARGET_STATUSES.has(target.status),
    ).length;
    const cancelled = targets.filter((target) => target.status === "cancelled").length;
    return {
      provider,
      total: targets.length,
      published,
      failed,
      active,
      cancelled,
      successRate: deliverySuccessRate(published, failed),
    };
  }).filter((provider) => provider.total > 0);

  const publishedTargets = providers.reduce((total, provider) => total + provider.published, 0);
  const failedTargets = providers.reduce((total, provider) => total + provider.failed, 0);
  const activeTargets = providers.reduce((total, provider) => total + provider.active, 0);
  const cancelledTargets = providers.reduce((total, provider) => total + provider.cancelled, 0);

  return {
    totalTargets: providers.reduce((total, provider) => total + provider.total, 0),
    publishedTargets,
    failedTargets,
    activeTargets,
    cancelledTargets,
    successRate: deliverySuccessRate(publishedTargets, failedTargets),
    providers,
  };
}

export type SchedulerMediaKind = "image" | "video" | "file";

/** Picker accepts these; images are converted to JPEG before upload. */
export const SCHEDULER_INPUT_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
] as const;

export const SCHEDULER_INPUT_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/*",
] as const;

export const SCHEDULER_INPUT_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
] as const;

export type SchedulerMediaCompatibility = {
  allowedKinds: SchedulerMediaKind[];
  allowedMimeTypes: string[];
  accept: string;
  maxMedia: number;
  disabled: boolean;
  summary: string;
};

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "m4v", "webm", "mpeg", "mpg"]);
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"]);
const DOCUMENT_EXTENSIONS = new Set(["pdf", "doc", "docx", "ppt", "pptx"]);

function extensionFromName(name: string) {
  const extension =
    name
      .split(".")
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, "") || "";
  return extension.slice(0, 5);
}

export function schedulerMediaKindForFile(file: {
  type?: string;
  name?: string;
}): SchedulerMediaKind | null {
  const mimeType = String(file.type || "").toLowerCase();
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if ((SCHEDULER_INPUT_DOCUMENT_MIME_TYPES as readonly string[]).includes(mimeType)) return "file";

  // Some browsers (especially macOS/iOS) leave File.type empty for camera/exports.
  const extension = extensionFromName(String(file.name || ""));
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  if (DOCUMENT_EXTENSIONS.has(extension)) return "file";
  return null;
}

function schedulerMediaKindForMime(mimeType: string): SchedulerMediaKind | null {
  return schedulerMediaKindForFile({ type: mimeType });
}

export function inferredSchedulerMimeType(file: { type?: string; name?: string }) {
  const mimeType = String(file.type || "")
    .trim()
    .toLowerCase();
  if (mimeType) return mimeType;
  const extension = extensionFromName(String(file.name || ""));
  if (extension === "mp4" || extension === "m4v" || extension === "mpeg" || extension === "mpg") {
    return "video/mp4";
  }
  if (extension === "mov") return "video/quicktime";
  if (extension === "webm") return "video/webm";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "png") return "image/png";
  if (extension === "gif") return "image/gif";
  if (extension === "webp") return "image/webp";
  if (extension === "pdf") return "application/pdf";
  return "";
}

export function schedulerMediaCompatibility(
  providers: readonly SocialProvider[],
): SchedulerMediaCompatibility {
  const selectedProviders = [...new Set(providers)];
  if (!selectedProviders.length) {
    return {
      allowedKinds: ["image", "video", "file"],
      allowedMimeTypes: [
        ...SCHEDULER_INPUT_IMAGE_MIME_TYPES,
        ...SCHEDULER_INPUT_VIDEO_MIME_TYPES,
        ...SCHEDULER_INPUT_DOCUMENT_MIME_TYPES,
      ],
      accept: ["image/*", "video/*", ".pdf"].join(","),
      maxMedia: SCHEDULER_MAX_MEDIA,
      disabled: false,
      summary: `Up to ${SCHEDULER_MAX_MEDIA} files per draft. Select destinations to see their shared media rules.`,
    };
  }

  const definitions = selectedProviders.map((provider) => SOCIAL_PROVIDER_DEFINITIONS[provider]);
  const supportsImages = definitions.every((definition) => definition.supportsImages);
  const supportsVideo = definitions.every((definition) => definition.supportsVideo);
  const supportsDocuments = definitions.every((definition) =>
    Boolean(definition.supportsDocuments),
  );
  const maxMedia = Math.min(...definitions.map((definition) => definition.maxMedia));
  const allowedKinds: SchedulerMediaKind[] = [
    ...(supportsImages ? (["image"] as const) : []),
    ...(supportsVideo ? (["video"] as const) : []),
    ...(supportsDocuments ? (["file"] as const) : []),
  ];
  const disabled = maxMedia === 0 || allowedKinds.length === 0;
  const names = definitions.map((definition) => definition.name).join(", ");

  if (disabled) {
    return {
      allowedKinds: [],
      allowedMimeTypes: [],
      accept: "",
      maxMedia: 0,
      disabled: true,
      summary: `${names} do not share a compatible media format. Schedule these destinations separately.`,
    };
  }

  const allowedMimeTypes = [
    ...(supportsImages ? [...SCHEDULER_INPUT_IMAGE_MIME_TYPES] : []),
    ...(supportsVideo ? [...SCHEDULER_INPUT_VIDEO_MIME_TYPES] : []),
    ...(supportsDocuments ? [...SCHEDULER_INPUT_DOCUMENT_MIME_TYPES] : []),
  ];
  const formatParts = [
    ...(supportsImages ? ["image"] : []),
    ...(supportsVideo ? ["video"] : []),
    ...(supportsDocuments ? ["PDF"] : []),
  ];
  const format = formatParts.join(", ").replace(/, ([^,]*)$/, ", or $1");
  // Prefer broad accept tokens. Mixed explicit MIME lists can make some browsers
  // open an empty/broken file picker with no error.
  const acceptParts = [
    ...(supportsImages ? ["image/*"] : []),
    ...(supportsVideo ? ["video/*"] : []),
    ...(supportsDocuments ? [".pdf", ".doc", ".docx", ".ppt", ".pptx"] : []),
  ];
  return {
    allowedKinds,
    allowedMimeTypes,
    accept: acceptParts.join(","),
    maxMedia,
    disabled: false,
    summary:
      maxMedia > 1 &&
      selectedProviders.some((provider) => provider === "facebook" || provider === "threads")
        ? `Up to ${maxMedia} images or one video per post. Images are saved as JPEG for network compatibility.`
        : `${maxMedia} ${format}${maxMedia === 1 ? "" : " files"} per post for the selected destinations. Images are saved as JPEG for network compatibility.`,
  };
}

export function prepareSchedulerMediaFiles<T extends { type: string; name?: string }>(
  files: readonly T[],
  currentCount: number,
  maxMedia = SCHEDULER_MAX_MEDIA,
  allowedKinds: readonly SchedulerMediaKind[] = ["image", "video", "file"],
  allowedMimeTypes: readonly string[] = [],
) {
  const supported = files.filter((file) => {
    const kind = schedulerMediaKindForFile(file);
    const mimeType = inferredSchedulerMimeType(file);
    const allowedKind = Boolean(kind && allowedKinds.includes(kind));
    const allowedMime =
      !allowedMimeTypes.length ||
      allowedMimeTypes.includes(mimeType) ||
      allowedMimeTypes.some(
        (candidate) => candidate.endsWith("/*") && mimeType.startsWith(candidate.slice(0, -1)),
      );
    return allowedKind && allowedMime;
  });
  const available = Math.max(0, maxMedia - Math.max(0, currentCount));
  return {
    accepted: supported.slice(0, available),
    rejectedCount: files.length - supported.length,
    overflowCount: Math.max(0, supported.length - available),
  };
}

export function deriveSocialPostStatus(
  statuses: readonly SchedulerTarget["status"][],
): SocialPostStatus | null {
  if (!statuses.length) return null;
  if (statuses.every((status) => status === "published")) return "published";
  if (statuses.every((status) => status === "cancelled")) return "cancelled";
  if (statuses.every((status) => status === "failed")) return "failed";
  if (statuses.some((status) => ACTIVE_SOCIAL_TARGET_STATUSES.has(status))) return "publishing";
  if (statuses.some((status) => status === "published")) return "partially_failed";
  return "failed";
}

export type SchedulerPost = {
  agentDraft?: boolean;
  automationNote?: string;
  reviewNotes?: string[];
  id: string;
  body: string;
  title: string | null;
  scheduledAt: string | null;
  timezone: string;
  status: SocialPostStatus;
  media: SchedulerMedia[];
  createdAt: string;
  targets: SchedulerTarget[];
};

export function schedulerPostEngagement(
  targets: readonly Pick<SchedulerTarget, "likes" | "comments">[],
) {
  const total = (metric: "likes" | "comments") =>
    targets.some((target) => target[metric] != null)
      ? targets.reduce((sum, target) => sum + (target[metric] || 0), 0)
      : null;
  return { likes: total("likes"), comments: total("comments") };
}

export function isSocialCalendarPost(
  post: Pick<SchedulerPost, "status" | "scheduledAt">,
): post is Pick<SchedulerPost, "status" | "scheduledAt"> & { scheduledAt: string } {
  return post.status !== "draft" && post.status !== "cancelled" && Boolean(post.scheduledAt);
}

export type SocialProviderSettings = Record<string, Record<string, unknown>>;

export const autoRepostSchema = z
  .object({
    afterHours: z.number().int().min(1).max(168),
    removeAfterHours: z.number().int().min(2).max(336).nullable(),
  })
  .superRefine((value, context) => {
    if (value.removeAfterHours != null && value.removeAfterHours <= value.afterHours) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["removeAfterHours"],
        message: "Remove the repost after its repost time.",
      });
    }
  });
export type AutoRepost = z.infer<typeof autoRepostSchema>;

export const scheduledInstagramAutoDmSchema = z
  .object({
    triggerType: z.enum(["comment_keyword", "any_comment"]),
    keyword: z.string().trim().max(80),
    excludedKeywords: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    matchType: z.enum(["contains", "exact"]).default("contains"),
    openingMessage: z.string().trim().min(1).max(1000),
    replyMessage: z.string().trim().min(1).max(1000),
    confirmationButtonLabel: z.string().trim().min(1).max(20).default("Send it"),
    publicReplyEnabled: z.boolean().default(false),
    publicReplyMessages: z.array(z.string().trim().min(1).max(300)).max(3).default([]),
    emailCaptureEnabled: z.boolean().default(false),
    emailPromptMessage: z.string().trim().min(1).max(700).nullable().default(null),
    followGateEnabled: z.boolean().default(false),
    followPromptMessage: z
      .string()
      .trim()
      .min(1)
      .max(700)
      .default("Follow this account, then tap I’ve followed."),
    followMaxRechecks: z.number().int().min(1).max(3).default(3),
    followFailAction: z.enum(["send_anyway", "withhold"]).default("send_anyway"),
    replyButtonLabel: z.string().trim().min(1).max(20).nullable().default(null),
    replyButtonUrl: z.string().url().max(2048).nullable().default(null),
  })
  .superRefine((value, context) => {
    if (value.triggerType === "comment_keyword" && !value.keyword) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["keyword"],
        message: "Add a comment keyword.",
      });
    }
    if (value.publicReplyEnabled && value.publicReplyMessages.length === 0)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["publicReplyMessages"],
        message: "Add at least one public reply.",
      });
    if (value.emailCaptureEnabled && !value.emailPromptMessage)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["emailPromptMessage"],
        message: "Add an email prompt.",
      });
    if (Boolean(value.replyButtonLabel) !== Boolean(value.replyButtonUrl))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["replyButtonUrl"],
        message: "Add both a button label and URL.",
      });
    if (value.replyButtonUrl && !value.replyButtonUrl.startsWith("https://"))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["replyButtonUrl"],
        message: "Use a secure https:// link.",
      });
  });
export type ScheduledInstagramAutoDm = z.infer<typeof scheduledInstagramAutoDmSchema>;

export const INSTAGRAM_TRIAL_GRADUATION_STRATEGIES = ["MANUAL", "SS_PERFORMANCE"] as const;
export type InstagramTrialGraduationStrategy =
  (typeof INSTAGRAM_TRIAL_GRADUATION_STRATEGIES)[number];

export type VideoCoverKind = "image" | "timestamp";

type SocialProviderDefinition = {
  name: string;
  color: string;
  maxText: number;
  maxTitle?: number;
  media: "optional" | "required" | "video-required";
  supportsImages: boolean;
  supportsVideo: boolean;
  supportsDocuments?: boolean;
  imageMimeTypes?: string[];
  videoMimeTypes?: string[];
  documentMimeTypes?: string[];
  maxMedia: number;
  requiresTitle?: boolean;
  requiresCommunity?: boolean;
  supportsLink?: boolean;
  /** Custom video cover: uploaded image, or a frame timestamp from the video. */
  videoCover?: VideoCoverKind;
  setupNote: string;
};

const CAPTION_FIELD_PROVIDERS = new Set<SocialProvider>([
  "instagram",
  "facebook",
  "threads",
  "tiktok",
  "linkedin",
  "twitter",
]);

export const YOUTUBE_THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;

export function schedulerUsesCaption(providers: readonly SocialProvider[]) {
  return providers.some((provider) => CAPTION_FIELD_PROVIDERS.has(provider));
}

export function schedulerCaptionLabel(providers: readonly SocialProvider[]) {
  const selected = [
    ...new Set(providers.filter((provider) => CAPTION_FIELD_PROVIDERS.has(provider))),
  ];
  if (selected.length === 1) {
    if (selected[0] === "instagram" || selected[0] === "tiktok") return "Caption";
    if (selected[0] === "twitter") return "Post";
    if (selected[0] === "threads") return "Thread";
    return "Post text";
  }
  return "Caption";
}

export function schedulerCaptionPlaceholder(providers: readonly SocialProvider[]) {
  const selected = [
    ...new Set(providers.filter((provider) => CAPTION_FIELD_PROVIDERS.has(provider))),
  ];
  if (selected.length === 1) {
    if (selected[0] === "instagram") return "Write an Instagram caption";
    if (selected[0] === "tiktok") return "Write a TikTok caption";
    if (selected[0] === "twitter") return "What's happening?";
    if (selected[0] === "threads") return "Start a thread";
    if (selected[0] === "linkedin") return "Share an update";
    if (selected[0] === "facebook") return "Write your post";
  }
  if (selected.length > 1) return "Write a caption for these networks";
  if (providers.includes("youtube") && selected.length === 0) {
    return "Tell viewers what this video is about";
  }
  return "What do you want to share?";
}

export function schedulerCaptionLimit(
  providers: readonly SocialProvider[],
  xCapabilities?: XAccountCapabilities | null,
) {
  const selected = providers.filter((provider) => CAPTION_FIELD_PROVIDERS.has(provider));
  if (!selected.length) return 10_000;
  return Math.min(
    ...selected.map((provider) =>
      provider === "twitter" && xCapabilities?.canPostLong
        ? X_LONG_POST_LIMIT
        : SOCIAL_PROVIDER_DEFINITIONS[provider].maxText,
    ),
  );
}

export function providerVideoCoverKind(provider: SocialProvider): VideoCoverKind | null {
  return SOCIAL_PROVIDER_DEFINITIONS[provider].videoCover || null;
}

export function parseSchedulerMediaSetting(value: unknown): SchedulerMedia | null {
  const parsed = schedulerMediaSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function providerSettingsMedia(settings: SocialProviderSettings): SchedulerMedia[] {
  const media: SchedulerMedia[] = [];
  for (const value of Object.values(settings)) {
    if (!value || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    const thumbnail = parseSchedulerMediaSetting(record.thumbnail);
    const cover = parseSchedulerMediaSetting(record.cover);
    if (thumbnail) media.push(thumbnail);
    if (cover) media.push(cover);
    if (record.kind === "article") {
      const article = xArticleDocument(record.article);
      if (article) {
        if (article.cover) media.push(article.cover);
        for (const block of article.blocks) if (block.kind === "image") media.push(block.media);
      }
    }
  }
  const reelAudio = instagramReelAudioSchema.safeParse(settings.instagram?.reelAudio);
  if (reelAudio.success) media.push(reelAudio.data.video);
  return media;
}

export function youtubeDescriptionFrom(body: string, settings: Record<string, unknown> = {}) {
  return typeof settings.description === "string" ? settings.description.trim() : body;
}

export function youtubeDescriptionBytes(description: string) {
  return new TextEncoder().encode(description).byteLength;
}

/** YouTube classifies new square or vertical videos up to 3 minutes as Shorts. */
export const YOUTUBE_SHORT_MAX_SECONDS = 180;

export type YouTubePostFormat = "video" | "short";

export type YouTubeVideoMeta = {
  durationSeconds: number;
  width: number;
  height: number;
};

export function youtubeDetectedFormat(meta: YouTubeVideoMeta | null): YouTubePostFormat | null {
  if (!meta) return null;
  const duration = Number(meta.durationSeconds);
  const width = Number(meta.width);
  const height = Number(meta.height);
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const squareOrVertical = height >= width;
  return squareOrVertical && duration <= YOUTUBE_SHORT_MAX_SECONDS ? "short" : "video";
}

export function resolvedYouTubeFormat(
  requested: unknown,
  detected: YouTubePostFormat | null,
): YouTubePostFormat {
  if (requested === "short" || requested === "video") return requested;
  return detected || "video";
}

export function youtubeDescriptionForUpload(body: string, settings: Record<string, unknown> = {}) {
  return youtubeDescriptionFrom(body, settings);
}

export function youtubePublishedUrl(videoId: string, format: YouTubePostFormat) {
  return format === "short"
    ? `https://www.youtube.com/shorts/${videoId}`
    : `https://www.youtube.com/watch?v=${videoId}`;
}

export function tiktokCoverTimestampMs(settings: Record<string, unknown> = {}) {
  const value = Number(settings.videoCoverTimestampMs);
  if (!Number.isFinite(value) || value < 0) return 1_000;
  return Math.min(Math.floor(value), 60 * 60 * 1_000);
}

export function clampTikTokCoverTimestampMs(timestampMs: number, durationMs: number) {
  const value = tiktokCoverTimestampMs({ videoCoverTimestampMs: timestampMs });
  if (!Number.isFinite(durationMs) || durationMs <= 0) return value;
  return Math.min(value, Math.max(0, Math.floor(durationMs) - 1));
}

function invalidVideoCover(
  provider: SocialProvider,
  name: string,
  settings: Record<string, unknown>,
  media: SchedulerMedia[],
) {
  const kind = providerVideoCoverKind(provider);
  if (!kind) return null;
  const hasVideo = media.some((item) => item.mimeType.startsWith("video/"));
  if (kind === "image") {
    const value = provider === "youtube" ? settings.thumbnail : settings.cover;
    const image = parseSchedulerMediaSetting(value);
    if (!image)
      return value == null
        ? null
        : `${name} thumbnail is invalid. Upload it again before publishing.`;
    if (!hasVideo) return `${name} thumbnails can only be added to a video.`;
    if (provider === "instagram" && media.length !== 1) {
      return "Instagram thumbnails are for a single Reel, not a carousel.";
    }
    if (!image.mimeType.startsWith("image/") || image.mimeType !== "image/jpeg") {
      return `${name} needs a JPEG thumbnail. Upload it again so Bento can convert it.`;
    }
    if (image.size > SOCIAL_IMAGE_OPTIMIZATION_MAX_BYTES) {
      return `${name} needs a smaller thumbnail. Upload it again so Bento can optimize it before scheduling.`;
    }
  }
  if (
    provider === "tiktok" &&
    settings.videoCoverTimestampMs != null &&
    settings.videoCoverTimestampMs !== ""
  ) {
    const value = Number(settings.videoCoverTimestampMs);
    if (!Number.isFinite(value) || value < 0) return "Choose a valid TikTok thumbnail frame.";
  }
  return null;
}

export const SOCIAL_PROVIDER_DEFINITIONS: Record<SocialProvider, SocialProviderDefinition> = {
  instagram: {
    name: "Instagram",
    color: "#E4405F",
    maxText: 2_200,
    media: "required",
    supportsImages: true,
    supportsVideo: true,
    // Meta Content Publishing accepts JPEG images only; videos are MP4/MOV.
    imageMimeTypes: ["image/jpeg"],
    videoMimeTypes: ["video/mp4", "video/quicktime"],
    maxMedia: INSTAGRAM_CAROUSEL_MAX_ITEMS,
    videoCover: "image",
    setupNote: "Professional Instagram accounts can publish after Meta app review.",
  },
  facebook: {
    name: "Facebook",
    color: "#1877F2",
    maxText: 5_000,
    media: "optional",
    supportsImages: true,
    supportsVideo: true,
    imageMimeTypes: ["image/jpeg", "image/png"],
    videoMimeTypes: ["video/mp4", "video/quicktime"],
    maxMedia: 10,
    setupNote: "Connect a Facebook Page you manage; personal timelines are not supported.",
  },
  threads: {
    name: "Threads",
    color: "#101010",
    maxText: 500,
    media: "optional",
    supportsImages: true,
    supportsVideo: true,
    imageMimeTypes: ["image/jpeg", "image/png"],
    videoMimeTypes: ["video/mp4", "video/quicktime"],
    maxMedia: THREADS_CAROUSEL_MAX_ITEMS,
    setupNote: "Publishing uses Meta's official Threads API.",
  },
  tiktok: {
    name: "TikTok",
    color: "#111111",
    maxText: 2_200,
    media: "required",
    supportsImages: true,
    supportsVideo: true,
    imageMimeTypes: ["image/jpeg", "image/webp"],
    videoMimeTypes: ["video/mp4", "video/quicktime", "video/webm"],
    maxMedia: TIKTOK_IMAGE_MAX_COUNT,
    videoCover: "timestamp",
    setupNote:
      "TikTok Login Kit and Content Posting are live; public Direct Posts still require TikTok's separate audit.",
  },
  linkedin: {
    name: "LinkedIn",
    color: "#0A66C2",
    maxText: 3_000,
    media: "optional",
    supportsImages: true,
    supportsVideo: true,
    supportsDocuments: true,
    imageMimeTypes: ["image/jpeg", "image/png", "image/gif"],
    videoMimeTypes: ["video/mp4", "video/quicktime"],
    documentMimeTypes: [...SCHEDULER_INPUT_DOCUMENT_MIME_TYPES],
    maxMedia: LINKEDIN_IMAGE_MAX_COUNT,
    setupNote: "Supports text, multi-image, video, and PDF/document posts for members.",
  },
  twitter: {
    name: "X",
    color: "#111111",
    maxText: X_STANDARD_POST_LIMIT,
    media: "optional",
    supportsImages: true,
    supportsVideo: true,
    imageMimeTypes: ["image/jpeg", "image/png", "image/gif", "image/webp"],
    videoMimeTypes: ["video/mp4", "video/quicktime"],
    maxMedia: X_IMAGE_MAX_COUNT,
    setupNote: `Supports text, up to ${X_IMAGE_MAX_COUNT} images, one GIF, or one video. Reconnect X after enabling media.write if uploads fail.`,
  },
  youtube: {
    name: "YouTube",
    color: "#FF0000",
    maxText: 5_000,
    maxTitle: 100,
    media: "video-required",
    supportsImages: false,
    supportsVideo: true,
    videoMimeTypes: ["video/mp4", "video/quicktime", "video/webm"],
    maxMedia: 1,
    requiresTitle: true,
    videoCover: "image",
    setupNote: "Public uploads require Google's OAuth consent and API compliance review.",
  },
  reddit: {
    name: "Reddit",
    color: "#FF4500",
    maxText: 10_000,
    maxTitle: 300,
    media: "optional",
    supportsImages: false,
    supportsVideo: false,
    maxMedia: 0,
    requiresTitle: true,
    requiresCommunity: true,
    supportsLink: true,
    setupNote:
      "Reddit Connect is temporarily hidden while Bento awaits Reddit Data API access approval.",
  },
};

export const schedulerMediaSchema = z.object({
  key: z.string().min(1).max(500),
  url: z.string().url().max(2_000),
  name: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(100),
  size: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024 * 1024),
});

export const instagramReelAudioSchema = z.object({
  sourceKey: z.string().min(1).max(500),
  video: schedulerMediaSchema.extend({ mimeType: z.literal("video/mp4") }),
  trackName: z.string().trim().min(1).max(255).nullable(),
  trackStartSeconds: z.number().finite().min(0).optional(),
  originalVolume: z.number().int().min(0).max(100),
  trackVolume: z.number().int().min(0).max(100),
});
export type InstagramReelAudio = z.infer<typeof instagramReelAudioSchema>;

export function instagramReelAudioFor(
  media: SchedulerMedia[],
  value: unknown,
): InstagramReelAudio | null {
  const parsed = instagramReelAudioSchema.safeParse(value);
  return parsed.success &&
    media.length === 1 &&
    media[0].mimeType.startsWith("video/") &&
    media[0].key === parsed.data.sourceKey
    ? parsed.data
    : null;
}

export const instagramCatalogAudioSchema = z.object({
  sourceKey: z.string().min(1).max(500),
  connectionId: z.string().uuid(),
  audioId: z.string().regex(/^\d{1,30}$/),
  trackStartSeconds: z
    .number()
    .finite()
    .min(0)
    .max(
      0,
      "Instagram catalog audio does not support a custom start time. Upload a licensed track instead.",
    )
    .optional(),
  title: z.string().trim().min(1).max(255),
  creator: z.string().max(255).nullable(),
  originalVolume: z.number().int().min(1).max(100),
  trackVolume: z.number().int().min(1).max(100),
});
export type InstagramCatalogAudio = z.infer<typeof instagramCatalogAudioSchema>;

export function instagramCatalogAudioFor(
  media: SchedulerMedia[],
  connectionId: string | undefined,
  value: unknown,
): InstagramCatalogAudio | null {
  const parsed = instagramCatalogAudioSchema.safeParse(value);
  return parsed.success &&
    connectionId === parsed.data.connectionId &&
    media.length === 1 &&
    media[0].mimeType.startsWith("video/") &&
    media[0].key === parsed.data.sourceKey
    ? parsed.data
    : null;
}

export const socialPostInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    body: z.string().max(X_LONG_POST_LIMIT),
    title: z.string().trim().max(300).optional().default(""),
    scheduledAt: z.string().datetime({ offset: true }).nullable(),
    timezone: z.string().min(1).max(100).default("UTC"),
    connectionIds: z.array(z.string().uuid()).max(20),
    media: z.array(schedulerMediaSchema).max(SCHEDULER_MAX_MEDIA).default([]),
    providerSettings: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
    connectionOverrides: z
      .record(
        z.string().uuid(),
        z
          .object({
            bodyOverride: z.string().max(X_LONG_POST_LIMIT).optional(),
            mentions: z.array(z.unknown()).max(20).optional(),
            xCommunity: xCommunityDraftSchema.nullable().optional(),
            threadReplies: xThreadRepliesSchema.nullable().optional(),
            firstComment: linkedInFirstCommentSchema.nullable().optional(),
          })
          .strict(),
      )
      .optional(),
    publishNow: z.boolean().default(false),
    asDraft: z.boolean().default(false),
  })
  .superRefine((value, context) => {
    if (
      Object.keys(value.connectionOverrides || {}).some((id) => !value.connectionIds.includes(id))
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose the destination before customizing its text.",
      });
    for (const [provider, settings] of Object.entries(value.providerSettings)) {
      for (const [key, schema] of [
        ["threadReplies", xThreadRepliesSchema],
        ["firstComment", linkedInFirstCommentSchema],
      ] as const) {
        if (settings[key] != null && !schema.safeParse(settings[key]).success)
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              key === "threadReplies"
                ? "X threads support up to 25 posts."
                : "LinkedIn first comments allow 1,250 characters.",
            path: ["providerSettings", provider, key],
          });
      }

      if (settings.mentions !== undefined) {
        const mentionBody =
          provider === "youtube" && typeof settings.description === "string"
            ? settings.description
            : typeof settings.bodyOverride === "string"
              ? settings.bodyOverride
              : value.body;
        if (
          !isPublicSocialProvider(provider) ||
          !Array.isArray(settings.mentions) ||
          settings.mentions.length > 20 ||
          validSocialMentions(mentionBody, provider as SocialProvider, settings.mentions).length !==
            settings.mentions.length
        )
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: "A selected mention no longer matches this platform's text. Choose it again.",
            path: ["providerSettings", provider, "mentions"],
          });
      }
      if (
        settings.bodyOverride !== undefined &&
        (typeof settings.bodyOverride !== "string" ||
          settings.bodyOverride.length > X_LONG_POST_LIMIT)
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Platform text is too long.",
          path: ["providerSettings", provider, "bodyOverride"],
        });
      }
      if (
        settings.titleOverride !== undefined &&
        (typeof settings.titleOverride !== "string" || settings.titleOverride.length > 300)
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Platform title is too long.",
          path: ["providerSettings", provider, "titleOverride"],
        });
      }
    }
    if (!value.asDraft && value.connectionIds.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose a publishing destination.",
        path: ["connectionIds"],
      });
    }
    const reddit = value.providerSettings.reddit || {};
    const instagram = value.providerSettings.instagram || {};
    if (instagram.isAiGenerated !== undefined && typeof instagram.isAiGenerated !== "boolean") {
      context.addIssue({
        code: "custom",
        message: "Choose whether this Instagram post contains AI-generated content.",
        path: ["providerSettings", "instagram", "isAiGenerated"],
      });
    }
    const youtubeSettings = value.providerSettings.youtube;
    if (youtubeSettings) {
      const parsed = youtubeUploadSettingsSchema.safeParse(youtubeSettings);
      if (!parsed.success)
        for (const issue of parsed.error.issues)
          context.addIssue({ ...issue, path: ["providerSettings", "youtube", ...issue.path] });
      if (!value.asDraft && youtubeSettings.publishAt) {
        const publishAt = Date.parse(String(youtubeSettings.publishAt));
        if (
          youtubeSettings.youtubePrivacy !== "private" ||
          publishAt <= Date.now() ||
          (value.scheduledAt && publishAt <= Date.parse(value.scheduledAt))
        )
          context.addIssue({
            code: "custom",
            path: ["providerSettings", "youtube", "publishAt"],
            message:
              "YouTube publish time must be in the future, after Bento uploads the video, with Private visibility.",
          });
      }
    }
    const twitter = value.providerSettings.twitter || {};
    if (twitter.xCommunity != null) {
      const shape = xCommunityDraftSchema.safeParse(twitter.xCommunity);
      const error = !shape.success
        ? "Add a valid X community link or ID, or choose Everyone."
        : !value.asDraft
          ? xCommunityError(twitter)
          : null;
      if (error)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: error,
          path: ["providerSettings", "twitter", "xCommunity"],
        });
    }
    if (!value.asDraft) {
      for (const [id, override] of Object.entries(value.connectionOverrides || {})) {
        const error = xCommunityError({ ...twitter, ...override });
        if (error)
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: error,
            path: ["connectionOverrides", id, "xCommunity"],
          });
      }
    }
    for (const provider of ["twitter", "linkedin"] as const) {
      const autoRepost = value.providerSettings[provider]?.autoRepost;
      if (autoRepost != null) {
        const result = autoRepostSchema.safeParse(autoRepost);
        if (!result.success) {
          for (const issue of result.error.issues) {
            context.addIssue({
              ...issue,
              path: ["providerSettings", provider, "autoRepost", ...issue.path],
            });
          }
        }
      }
    }
    if (twitter.kind != null && twitter.kind !== "post" && twitter.kind !== "article") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose a valid X publishing format.",
        path: ["providerSettings", "twitter", "kind"],
      });
    }
    if (twitter.kind === "article" && twitter.article != null) {
      const articleError = xArticleDocumentError(twitter.article);
      if (articleError)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: articleError,
          path: ["providerSettings", "twitter", "article"],
        });
      const article = xArticleDocument(twitter.article);
      if (
        article &&
        xArticlePlainText(article) !==
          (typeof twitter.bodyOverride === "string" ? twitter.bodyOverride : value.body)
      )
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "X Article text is out of sync.",
          path: ["body"],
        });
    }
    if (instagram.catalogAudio != null) {
      const catalog = instagramCatalogAudioSchema.safeParse(instagram.catalogAudio);
      if (
        !catalog.success ||
        !value.connectionIds.includes(catalog.data.connectionId) ||
        !instagramCatalogAudioFor(value.media, catalog.data.connectionId, instagram.catalogAudio) ||
        instagram.reelAudio != null
      )
        context.addIssue({
          code: "custom",
          message: "Choose Instagram audio for the selected Reel and account.",
          path: ["providerSettings", "instagram", "catalogAudio"],
        });
    }
    if (instagram.reelAudio != null && !instagramReelAudioFor(value.media, instagram.reelAudio)) {
      context.addIssue({
        code: "custom",
        message: "Apply your audio mix to the selected Instagram Reel video.",
        path: ["providerSettings", "instagram", "reelAudio"],
      });
    }
    if (instagram.trialReel != null && typeof instagram.trialReel !== "boolean") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Instagram Trial Reel must be true or false.",
        path: ["providerSettings", "instagram", "trialReel"],
      });
    }
    if (!value.asDraft)
      for (const provider of ["twitter", "facebook"] as const) {
        const config = value.providerSettings[provider]?.scheduledAutoDm;
        if (config == null) continue;
        const automation = scheduledPostAutoDmSchemas[provider].safeParse(config);
        if (!automation.success)
          for (const issue of automation.error.issues)
            context.addIssue({
              ...issue,
              path: ["providerSettings", provider, "scheduledAutoDm", ...issue.path],
            });
        if (provider === "twitter" && twitter.kind === "article")
          context.addIssue({
            code: "custom",
            path: ["providerSettings", provider, "scheduledAutoDm"],
            message: "X Auto DM requires a Post, not an Article.",
          });
      }
    if (!value.asDraft && instagram.scheduledAutoDm != null) {
      const automation = scheduledInstagramAutoDmSchema.safeParse(instagram.scheduledAutoDm);
      if (!automation.success) {
        for (const issue of automation.error.issues) {
          context.addIssue({
            ...issue,
            path: ["providerSettings", "instagram", "scheduledAutoDm", ...issue.path],
          });
        }
      } else if (!value.media.some((item) => /^(image|video)\//.test(item.mimeType))) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Add an Instagram photo, carousel or video to schedule an auto DM.",
        });
      }
    }
    if (
      instagram.graduationStrategy != null &&
      !INSTAGRAM_TRIAL_GRADUATION_STRATEGIES.includes(
        instagram.graduationStrategy as InstagramTrialGraduationStrategy,
      )
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose a valid Instagram Trial Reel graduation strategy.",
        path: ["providerSettings", "instagram", "graduationStrategy"],
      });
    }
    if (
      !value.body &&
      !Object.values(value.connectionOverrides || {}).some((settings) =>
        settings.bodyOverride?.trim(),
      ) &&
      !Object.values(value.providerSettings).some(
        (settings) => typeof settings.bodyOverride === "string" && settings.bodyOverride.trim(),
      ) &&
      value.media.length === 0 &&
      !value.title &&
      !Object.values(value.providerSettings).some(
        (settings) => typeof settings.titleOverride === "string" && settings.titleOverride.trim(),
      ) &&
      !(reddit.kind === "link" && typeof reddit.url === "string" && reddit.url.trim())
    ) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Add text, media, or a link." });
    }
    if (!value.asDraft && !value.publishNow && !value.scheduledAt) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Choose a publish time." });
    }
    if (value.asDraft && value.publishNow) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A draft cannot be published immediately.",
      });
    }
    if (new Set(value.connectionIds).size !== value.connectionIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A publishing destination was selected more than once.",
        path: ["connectionIds"],
      });
    }
    if (
      !value.asDraft &&
      value.scheduledAt &&
      new Date(value.scheduledAt).getTime() < Date.now() - 60_000
    ) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Choose a future publish time." });
    }
  });

export type SocialPostInput = z.infer<typeof socialPostInputSchema>;

function hasInvalidPublishingText(text: string) {
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (
      (code < 32 && ![9, 10, 13].includes(code)) ||
      code === 127 ||
      (code >= 0xd800 && code <= 0xdfff)
    )
      return true;
  }
  return false;
}

export function metaPhotoBatchError(provider: "facebook" | "threads", media: SchedulerMedia[]) {
  const { name, maxMedia } = SOCIAL_PROVIDER_DEFINITIONS[provider];
  if (
    media.length > maxMedia ||
    (media.length > 1 && media.some((item) => !item.mimeType.startsWith("image/")))
  )
    return `${name} supports up to ${maxMedia} images or one video per post.`;
  return null;
}

export function validatePostForProviders(
  body: string,
  media: SchedulerMedia[],
  providers: SocialProvider[],
  title = "",
  providerSettings: SocialProviderSettings = {},
  xCapabilities?: XAccountCapabilities | null,
  tiktokDirectPostAudited = false,
  validationStage: "publish" | "draft_handoff" | "delivery" = "publish",
) {
  const errors: Partial<Record<SocialProvider, string>> = {};
  for (const provider of providers) {
    const definition = SOCIAL_PROVIDER_DEFINITIONS[provider];
    const settings = providerSettings[provider] || {};
    const textFields = [
      typeof settings.bodyOverride === "string" ? settings.bodyOverride : body,
      typeof settings.titleOverride === "string" ? settings.titleOverride : title,
      ...(provider === "youtube" && typeof settings.description === "string"
        ? [settings.description]
        : []),
      ...(provider === "linkedin" && typeof settings.firstComment === "string"
        ? [settings.firstComment]
        : []),
      ...(provider === "twitter" && Array.isArray(settings.threadReplies)
        ? settings.threadReplies.filter((part): part is string => typeof part === "string")
        : []),
    ];
    if (textFields.some(hasInvalidPublishingText)) {
      errors[provider] =
        `${definition.name} text contains invalid Unicode or control characters. Edit the text before publishing.`;
      continue;
    }
    if (media.some((item) => !schedulerMediaKindForMime(item.mimeType))) {
      errors[provider] =
        `${definition.name} has an unsupported media attachment. Remove or replace it before publishing.`;
      continue;
    }
    const followUpError =
      provider === "twitter"
        ? xThreadError(
            typeof settings.bodyOverride === "string" ? settings.bodyOverride : body,
            settings,
          )
        : provider === "linkedin"
          ? linkedInFirstCommentError(settings)
          : null;
    if (followUpError) {
      errors[provider] = followUpError;
      continue;
    }

    if (provider === "twitter") {
      const communityError = xCommunityError(settings);
      if (communityError) {
        errors.twitter = communityError;
        continue;
      }
    }
    if (provider === "facebook" || provider === "threads") {
      const error = metaPhotoBatchError(provider, media);
      if (error) {
        errors[provider] = error;
        continue;
      }
    }
    if (provider === "tiktok") {
      const videos = media.filter((item) => item.mimeType.startsWith("video/"));
      if (videos.length && media.length !== 1) {
        errors.tiktok =
          videos.length > 1
            ? "TikTok accepts one video per post."
            : "TikTok cannot mix images and video in one post.";
        continue;
      }
    }
    const sizeError = media.map((item) => socialMediaSizeError(provider, item)).find(Boolean);
    if (sizeError) {
      errors[provider] = sizeError;
      continue;
    }
    const providerBody = normalizeDashes(
      typeof settings.bodyOverride === "string" ? settings.bodyOverride : body,
    );
    const providerTitle = normalizeDashes(
      typeof settings.titleOverride === "string" ? settings.titleOverride : title,
    );
    if (provider === "instagram") {
      // Count caption tags, excluding URL fragments and email addresses.
      const caption = providerBody.replace(/https?:\/\/\S+/g, "");
      const hashtags = caption.match(/(?<![\p{L}\p{M}\p{N}_])#[\p{L}\p{M}\p{N}_]+/gu) || [];
      const mentions = caption.match(/(?<![A-Za-z0-9._%+])@[A-Za-z0-9._]+/g) || [];
      if (hashtags.length > 30 || mentions.length > 20) {
        errors.instagram =
          "Instagram captions allow up to 30 hashtags and 20 @mentions. Edit the caption before publishing.";
        continue;
      }
    }
    const xArticle = provider === "twitter" && settings.kind === "article";
    if (xArticle) {
      if (providers.length !== 1) {
        errors.twitter = "Publish an X Article to X only.";
        continue;
      }
      if (validationStage !== "delivery" && !xCapabilities?.canPublishArticles) {
        errors.twitter =
          "X Articles require a Premium, Premium+, or eligible organization account.";
        continue;
      }
      if (!providerTitle.trim()) {
        errors.twitter = "Give your X Article a title.";
        continue;
      }
      if (!providerBody.trim()) {
        errors.twitter = "Write the X Article body.";
        continue;
      }
      if (media.length) {
        errors.twitter = "Add Article images in the Article editor, not as post attachments.";
        continue;
      }
      if (settings.article != null) {
        const articleError = xArticleDocumentError(settings.article);
        if (articleError) {
          errors.twitter = articleError;
          continue;
        }
        const article = xArticleDocument(settings.article)!;
        if (xArticlePlainText(article) !== providerBody) {
          errors.twitter = "X Article text is out of sync.";
          continue;
        }
      }
    }
    const textForLimit =
      provider === "youtube"
        ? normalizeDashes(youtubeDescriptionFrom(providerBody, settings))
        : providerBody;
    if (provider === "youtube") {
      const settingsError = youtubeSettingsError(settings);
      if (settingsError) {
        errors.youtube = settingsError;
        continue;
      }
      if (youtubeDescriptionBytes(textForLimit) > 5_000) {
        errors.youtube =
          "YouTube descriptions allow 5,000 UTF-8 bytes. Shorten the description before publishing.";
        continue;
      }
      if (/[<>]/.test(textForLimit + providerTitle)) {
        errors.youtube =
          "YouTube titles and descriptions cannot contain angle brackets (< or >). Edit the text before publishing.";
        continue;
      }
    }
    const maxText =
      provider === "twitter" &&
      settings.threadReplies == null &&
      (xCapabilities?.canPostLong ||
        validationStage === "draft_handoff" ||
        validationStage === "delivery")
        ? X_LONG_POST_LIMIT
        : definition.maxText;
    const textLength =
      provider === "twitter" && !xArticle && maxText === X_STANDARD_POST_LIMIT
        ? xPostTextLength(textForLimit)
        : textForLimit.length;
    if (textLength > maxText) {
      errors[provider] = `${definition.name} allows ${maxText.toLocaleString()} characters.`;
      continue;
    }
    if (definition.media === "required" && media.length === 0) {
      errors[provider] = `${definition.name} needs an image or video.`;
      continue;
    }
    if (
      definition.media === "video-required" &&
      !media.some((item) => item.mimeType.startsWith("video/"))
    ) {
      errors[provider] = `${definition.name} needs a video.`;
      continue;
    }
    if (media.length > definition.maxMedia) {
      errors[provider] = definition.maxMedia
        ? `${definition.name} accepts up to ${definition.maxMedia} media file${definition.maxMedia === 1 ? "" : "s"} per scheduled post.`
        : `${definition.name} currently accepts text-only scheduled posts.`;
      continue;
    }
    if (!definition.supportsImages && media.some((item) => item.mimeType.startsWith("image/"))) {
      errors[provider] = `${definition.name} does not accept image-only posts.`;
      continue;
    }
    if (!definition.supportsVideo && media.some((item) => item.mimeType.startsWith("video/"))) {
      errors[provider] = `${definition.name} does not accept video posts yet.`;
      continue;
    }
    if (
      !definition.supportsDocuments &&
      media.some((item) => schedulerMediaKindForMime(item.mimeType) === "file")
    ) {
      errors[provider] = `${definition.name} does not accept PDF or document uploads.`;
      continue;
    }
    if (
      definition.imageMimeTypes?.length &&
      media.some(
        (item) =>
          item.mimeType.startsWith("image/") && !definition.imageMimeTypes!.includes(item.mimeType),
      )
    ) {
      errors[provider] =
        `${definition.name} needs a JPEG image. Remove the current file and upload it again so Bento can convert it.`;
      continue;
    }
    if (
      definition.videoMimeTypes?.length &&
      media.some((item) => {
        if (!item.mimeType.startsWith("video/")) return false;
        return !definition.videoMimeTypes!.some(
          (mimeType) =>
            mimeType === item.mimeType ||
            (mimeType.endsWith("/*") && item.mimeType.startsWith(mimeType.slice(0, -1))),
        );
      })
    ) {
      errors[provider] = `${definition.name} needs an MP4 or MOV video.`;
      continue;
    }
    if (
      definition.documentMimeTypes?.length &&
      media.some(
        (item) =>
          schedulerMediaKindForMime(item.mimeType) === "file" &&
          !definition.documentMimeTypes!.includes(item.mimeType),
      )
    ) {
      errors[provider] = `${definition.name} needs a PDF or Office document.`;
      continue;
    }
    if (
      provider === "linkedin" &&
      media.some((item) => item.mimeType.startsWith("image/")) &&
      media.some((item) => item.mimeType.startsWith("video/"))
    ) {
      errors[provider] = "LinkedIn cannot mix images and video in one post.";
      continue;
    }
    if (provider === "linkedin") {
      if (media.filter((item) => item.mimeType.startsWith("video/")).length > 1) {
        errors.linkedin = "LinkedIn accepts one video per post.";
        continue;
      }
      if (media.filter((item) => schedulerMediaKindForMime(item.mimeType) === "file").length > 1) {
        errors.linkedin = "LinkedIn accepts one document per post.";
        continue;
      }
    }
    if (provider === "twitter") {
      const images = media.filter((item) => item.mimeType.startsWith("image/"));
      const videos = media.filter((item) => item.mimeType.startsWith("video/"));
      const gifs = images.filter((item) => item.mimeType === "image/gif");
      const stills = images.filter((item) => item.mimeType !== "image/gif");
      if (videos.length && images.length) {
        errors.twitter = "X cannot mix images and video in one post.";
        continue;
      }
      if (videos.length > 1) {
        errors.twitter = "X accepts one video per post.";
        continue;
      }
      if (gifs.length && (stills.length || videos.length)) {
        errors.twitter = "X GIF posts cannot include other images or video.";
        continue;
      }
      if (gifs.length > 1) {
        errors.twitter = "X accepts one GIF per post.";
        continue;
      }
      if (stills.length > X_IMAGE_MAX_COUNT) {
        errors.twitter = `X accepts up to ${X_IMAGE_MAX_COUNT} images per post.`;
        continue;
      }
    }
    if (
      provider === "linkedin" &&
      media.some((item) => schedulerMediaKindForMime(item.mimeType) === "file") &&
      media.some((item) => item.mimeType.startsWith("image/") || item.mimeType.startsWith("video/"))
    ) {
      errors[provider] = "LinkedIn document posts cannot include images or video.";
      continue;
    }
    if (definition.requiresTitle && !providerTitle.trim()) {
      errors[provider] =
        provider === "youtube"
          ? "YouTube needs a video title."
          : `${definition.name} needs a post title.`;
      continue;
    }
    if (definition.maxTitle && providerTitle.trim().length > definition.maxTitle) {
      errors[provider] =
        `${definition.name} allows ${definition.maxTitle.toLocaleString()} title characters.`;
      continue;
    }
    if (
      provider === "instagram" &&
      settings.trialReel === true &&
      (media.length !== 1 || !media[0]?.mimeType.startsWith("video/"))
    ) {
      errors.instagram = "Instagram Trial Reels need a single video.";
      continue;
    }
    const coverError = invalidVideoCover(provider, definition.name, settings, media);
    if (coverError) {
      errors[provider] = coverError;
      continue;
    }
    if (provider === "tiktok") {
      const privacy = String(settings.privacyLevel || "");
      if (!privacy) {
        errors.tiktok = "Choose a TikTok privacy setting.";
        continue;
      }
      if (!tiktokDirectPostAudited && privacy !== "SELF_ONLY") {
        errors.tiktok =
          "Public TikTok publishing requires the separate Content Posting API Direct Post audit. Until it is approved, use a private TikTok account and Only me (SELF_ONLY).";
        continue;
      }
      if (
        settings.commercialContent === true &&
        settings.brandOrganicToggle !== true &&
        settings.brandContentToggle !== true
      ) {
        errors.tiktok =
          "Choose whether the TikTok post promotes your brand, another brand, or both.";
        continue;
      }
      if (settings.brandContentToggle === true && privacy === "SELF_ONLY") {
        errors.tiktok = "TikTok branded content cannot use Only me privacy.";
        continue;
      }
      const duration = Number(settings.videoDurationSeconds);
      const maximum = Number(settings.maxVideoPostDurationSec);
      if (
        media.some((item) => item.mimeType.startsWith("video/")) &&
        Number.isFinite(duration) &&
        Number.isFinite(maximum) &&
        maximum > 0 &&
        duration > maximum
      ) {
        errors.tiktok = `This TikTok account accepts videos up to ${maximum} seconds.`;
        continue;
      }
    }
    if (provider === "reddit") {
      const community = String(settings.community || "")
        .trim()
        .replace(/^r\//i, "");
      if (!/^[A-Za-z0-9_]{2,21}$/.test(community)) {
        errors.reddit = "Choose a valid Reddit community, such as creators or r/creators.";
        continue;
      }
      const kind = String(settings.kind || "self");
      if (kind !== "self" && kind !== "link") {
        errors.reddit = "Choose a Reddit text post or link post.";
        continue;
      }
      if (kind === "self" && !providerBody.trim()) {
        errors.reddit = "Reddit text posts need post text.";
        continue;
      }
      if (kind === "link") {
        if (providerBody.trim()) {
          errors.reddit =
            "Choose a Reddit text post to include this body, or remove the body from the link post.";
          continue;
        }
        try {
          const url = new URL(String(settings.url || ""));
          if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
        } catch {
          errors.reddit = "Reddit link posts need a valid https:// URL.";
        }
      }
    }
    if (
      !providerBody.trim() &&
      media.length === 0 &&
      !(provider === "reddit" && settings.kind === "link")
    ) {
      errors[provider] = `${definition.name} needs text or media.`;
    }
  }
  return errors;
}

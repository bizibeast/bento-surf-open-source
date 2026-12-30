import { youtubeUploadMetadata } from "./youtube-settings";
import { finishYouTubeAttachments } from "./youtube-publishing.server";
import { INSTAGRAM_AUDIO_GRAPH_URL, instagramAudioAuthorization } from "./instagram-audio.server";
import {
  runSocialPublishSequence,
  type SocialPublishProgress,
} from "./social-publish-sequence.server";
import {
  xThreadReplies,
  xThreadError,
  linkedInFirstCommentError,
  LINKEDIN_COMMENT_SCOPE,
} from "./scheduler-follow-ups";
import {
  activateScheduledPostAutoDm,
  reconcileScheduledPostAutoDms,
} from "./scheduled-post-auto-dm.server";
import {
  reserveProviderUsage,
  withProviderBudgetWorkspace,
  ProviderBudgetError,
} from "./provider-budget.server";
/* eslint-disable @typescript-eslint/no-explicit-any -- Scheduler tables land with the paired migration. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { renderSocialMentions } from "./social-mentions";
import { normalizeDashes } from "./text/dashes";
import { decryptServerSecret, encryptServerSecret } from "./secret-crypto.server";
import {
  deriveSocialPostStatus,
  metaPhotoBatchError,
  parseRetryAfterSeconds,
  socialRetryDelaySeconds,
  SOCIAL_PROVIDER_DEFINITIONS,
  schedulerMediaSchema,
  validatePostForProviders,
  parseSchedulerMediaSetting,
  instagramReelAudioFor,
  instagramCatalogAudioFor,
  instagramCatalogAudioSchema,
  resolvedYouTubeFormat,
  tiktokCoverTimestampMs,
  youtubeDescriptionForUpload,
  youtubePublishedUrl,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  type InstagramTrialGraduationStrategy,
  type SchedulerMedia,
  type SocialProvider,
  type YouTubePostFormat,
} from "./social-scheduler";
import { getPlan } from "./plan.server";
import { SOCIAL_CONNECTION_COLUMNS } from "./large-table-columns";
import { prepareSocialImageUrl } from "./social-image-variants.server";
import { socialMediaByteLimit } from "./social-media-limits";
import { validateMediaObjectKey } from "./r2-storage.server";
import { planHasEntitlement } from "./plans";
import {
  downloadProviderMedia,
  openProviderMedia,
  providerMediaChunks,
  INSTAGRAM_CAROUSEL_MAX_ITEMS,
  TIKTOK_IMAGE_MAX_COUNT,
  LINKEDIN_IMAGE_MAX_COUNT,
  LINKEDIN_DOCUMENT_MAX_BYTES,
  LINKEDIN_IMAGE_MAX_BYTES,
  LINKEDIN_VIDEO_MAX_BYTES,
  ProviderMediaDownloadError,
  X_GIF_MAX_BYTES,
  X_IMAGE_MAX_COUNT,
  X_IMAGE_MAX_BYTES,
  X_MEDIA_CHUNK_BYTES,
  LINKEDIN_VIDEO_PART_BYTES,
  X_VIDEO_MAX_BYTES,
} from "./social-provider-media";
import { socialProviderUsesMock } from "./social-provider-mode";
import { enqueueEmail } from "./email.server";
import {
  X_LONG_POST_LIMIT,
  X_STANDARD_POST_LIMIT,
  xPostTextLength,
  xArticleContentState,
  xArticleDocument,
  xArticleDocumentError,
} from "./x-account";
import { fetchXAccountCapabilities } from "./x-account.server";
import { xCommunityError, xCommunityFromSettings, xCommunityId } from "./x-community";
import {
  activateScheduledInstagramAutoDm,
  reconcileScheduledInstagramAutoDms,
} from "./scheduled-instagram-auto-dm.server";

export type SocialPublishMessage = {
  kind: "social_publish";
  targetId: string;
  idempotencyKey: string;
};

type PublishResult = { id: string; url?: string; pending?: boolean; incomplete?: string };

export type RedditCommunity = {
  name: string;
  title: string;
  subscribers: number | null;
  submissionType: "any" | "link" | "self";
  over18: boolean;
};

const REDDIT_USER_AGENT = "web:bento.surf.scheduler:1.0 (by /u/bentosurf)";

import {
  ProviderError,
  needsSocialReconnect,
  socialReconnectMessage,
} from "./social-provider-error";
import { withSocialTokenRefresh } from "./social-token-refresh.server";
export { ProviderError } from "./social-provider-error";

function unconfirmedPublication(provider: SocialProvider) {
  return new ProviderError(
    `${SOCIAL_PROVIDER_DEFINITIONS[provider].name} did not confirm the complete post. Check the platform before retrying to avoid a duplicate.`,
    "outcome_unknown",
    false,
  );
}

function publicationId(value: unknown, provider: SocialProvider): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim())
    throw unconfirmedPublication(provider);
  return value;
}

function mediaReceiptId(value: unknown, provider: SocialProvider): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim())
    throw new ProviderError(
      `${SOCIAL_PROVIDER_DEFINITIONS[provider].name} did not confirm the media upload.`,
      "invalid_response",
      false,
    );
  return value;
}

export async function providerJson(
  url: string,
  init: RequestInit,
  provider: SocialProvider,
  publication = false,
) {
  if (
    provider === "twitter" &&
    init.method === "POST" &&
    /^\/2\/(tweets|articles)(\/|$)/.test(new URL(url).pathname)
  ) {
    try {
      await reserveProviderUsage("x_write_actions");
    } catch (error) {
      if (error instanceof ProviderBudgetError)
        throw new ProviderError(error.message, "budget_exhausted", false);
      throw error;
    }
  }
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(120_000),
    });
    text = await response.text();
  } catch (error) {
    if (publication) throw unconfirmedPublication(provider);
    throw error;
  }
  if (publication && (response.status === 408 || response.status >= 500))
    throw unconfirmedPublication(provider);
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    if (publication && response.ok) throw unconfirmedPublication(provider);
    data = { raw: text.slice(0, 500) };
  }
  if (
    publication &&
    response.ok &&
    (!data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      (Array.isArray(data.errors) && data.errors.length > 0))
  )
    throw unconfirmedPublication(provider);
  const providerErrorCode = data.error?.code;
  const providerReportedError = Boolean(data.error) && !["ok", "0", 0].includes(providerErrorCode);
  if (!response.ok || providerReportedError) {
    const retryable = response.status === 429 || response.status >= 500;
    const code = String(
      data.error?.code ||
        (typeof data.error === "string" ? data.error : null) ||
        data.code ||
        response.status,
    );
    const rawMessage =
      data.error?.message ||
      data.detail ||
      data.title ||
      data.message ||
      data.error_description ||
      (typeof data.error === "string" ? data.error : undefined) ||
      `${provider} rejected the post`;
    const providerMessage =
      code === "url_ownership_unverified"
        ? "TikTok rejected the media URL because your application domain is not verified under URL properties in the TikTok developer app. Verify domain ownership, then retry."
        : code === "unaudited_client_can_only_post_to_private_accounts"
          ? "Unaudited / sandbox TikTok apps can only post when the TikTok account is private and privacy is Only me (SELF_ONLY)."
          : code === "privacy_level_option_mismatch"
            ? "That TikTok privacy option is not allowed for this account right now. Use Only me while the app is in sandbox / unaudited."
            : rawMessage;
    throw new ProviderError(
      String(providerMessage).slice(0, 500),
      code,
      retryable,
      response.status,
      parseRetryAfterSeconds(response.headers.get("retry-after")),
    );
  }
  return { data, response };
}

async function providerBinaryPut(url: string, body: Uint8Array, contentType: string) {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: Uint8Array.from(body),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) {
    throw new ProviderError(
      `Upload failed with HTTP ${response.status}.`,
      String(response.status),
      response.status === 429 || response.status >= 500,
      response.status,
      parseRetryAfterSeconds(response.headers.get("retry-after")),
    );
  }
  return {
    response,
    etag: (response.headers.get("etag") || "").replaceAll('"', "").trim(),
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertPhotoBatch(provider: "facebook" | "threads", media: SchedulerMedia[]) {
  const error = metaPhotoBatchError(provider, media);
  if (error) throw new ProviderError(error, "invalid_media", false);
}

async function createThreadsContainer(userId: string, params: URLSearchParams) {
  const created = await providerJson(
    `https://graph.threads.net/v1.0/${userId}/threads`,
    { method: "POST", body: params },
    "threads",
  );
  return mediaReceiptId(created.data.id, "threads");
}

// Keep the ordered children in the queue's pending ID until the carousel exists.
const THREADS_CHILDREN = "children:";

export async function publishThreads(
  userId: string,
  token: string,
  body: string,
  media: SchedulerMedia[],
) {
  assertPhotoBatch("threads", media);
  if (media.length > 1) {
    const ids: string[] = [];
    for (const item of media) {
      ids.push(
        await createThreadsContainer(
          userId,
          new URLSearchParams({
            access_token: token,
            media_type: "IMAGE",
            image_url: item.url,
            is_carousel_item: "true",
          }),
        ),
      );
    }
    return { id: THREADS_CHILDREN + ids.join(","), pending: true };
  }
  const params = new URLSearchParams({ access_token: token, text: body });
  const first = media[0];
  if (first?.mimeType.startsWith("video/")) {
    params.set("media_type", "VIDEO");
    params.set("video_url", first.url);
  } else if (first) {
    params.set("media_type", "IMAGE");
    params.set("image_url", first.url);
  } else {
    params.set("media_type", "TEXT");
  }
  return { id: await createThreadsContainer(userId, params), pending: true };
}

async function threadsContainerReady(containerId: string, token: string) {
  const statusResult = await providerJson(
    `https://graph.threads.net/v1.0/${containerId}?fields=status,error_message&access_token=${encodeURIComponent(token)}`,
    { method: "GET" },
    "threads",
  );
  const status = String(statusResult.data.status || "").toUpperCase();
  if (status === "ERROR" || status === "EXPIRED") {
    throw new ProviderError(
      String(statusResult.data.error_message || "Threads could not process this media."),
      `container_${status.toLowerCase()}`,
      false,
    );
  }
  if (status === "PUBLISHED") {
    // The provider accepted a previous write, but its post ID was not saved.
    // A container ID is not a post ID. Do not submit this container again.
    throw new ProviderError(
      "Threads confirms this post was published, but its link could not be recovered. Check your profile before taking further action.",
      "outcome_unknown",
      false,
    );
  }
  return status === "FINISHED";
}

export async function finishThreads(
  userId: string,
  containerId: string,
  token: string,
  body: string,
) {
  if (containerId.startsWith(THREADS_CHILDREN)) {
    const children = containerId.slice(THREADS_CHILDREN.length);
    for (const id of children.split(",")) {
      if (!(await threadsContainerReady(id, token))) return { id: containerId, pending: true };
    }
    const id = await createThreadsContainer(
      userId,
      new URLSearchParams({
        access_token: token,
        media_type: "CAROUSEL",
        children,
        text: body,
      }),
    );
    return { id, pending: true };
  }
  if (!(await threadsContainerReady(containerId, token))) return { id: containerId, pending: true };
  const published = await providerJson(
    `https://graph.threads.net/v1.0/${userId}/threads_publish`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: token, creation_id: containerId }),
    },
    "threads",
    true,
  );
  return { id: publicationId(published.data.id, "threads") };
}

export function buildInstagramMediaParams(
  body: string,
  media: Pick<SchedulerMedia, "url" | "mimeType">,
  settings: Record<string, unknown> = {},
) {
  const params = new URLSearchParams({ caption: body });
  if (settings.isAiGenerated === true) params.set("is_ai_generated", "true");
  if (media.mimeType.startsWith("video/")) {
    params.set("media_type", "REELS");
    params.set("video_url", media.url);
    const cover = parseSchedulerMediaSetting(settings.cover);
    if (cover?.url) params.set("cover_url", cover.url);
    const audio = instagramCatalogAudioSchema.safeParse(settings.catalogAudio);
    if (audio.success) {
      params.set(
        "audio_configuration",
        JSON.stringify({
          audio_id: audio.data.audioId,
          audio_volume: audio.data.trackVolume,
          video_volume: audio.data.originalVolume,
        }),
      );
    }
    if (settings.trialReel === true) {
      const graduationStrategy: InstagramTrialGraduationStrategy =
        settings.graduationStrategy === "SS_PERFORMANCE" ? "SS_PERFORMANCE" : "MANUAL";
      params.set("trial_params", JSON.stringify({ graduation_strategy: graduationStrategy }));
    }
  } else {
    params.set("image_url", media.url);
  }
  return params;
}

export async function publishInstagram(
  userId: string,
  token: string,
  body: string,
  media: SchedulerMedia[],
  settings: Record<string, unknown> = {},
  graphUrl = "https://graph.instagram.com/v25.0",
) {
  if (!media.length)
    throw new ProviderError("Instagram needs an image or video.", "media_required", false);
  if (media.length > INSTAGRAM_CAROUSEL_MAX_ITEMS)
    throw new ProviderError(
      `Instagram accepts up to ${INSTAGRAM_CAROUSEL_MAX_ITEMS} images or videos per carousel.`,
      "media_limit",
      false,
    );

  for (const item of media) {
    if (item.mimeType.startsWith("image/") && item.mimeType !== "image/jpeg") {
      throw new ProviderError(
        "Instagram only accepts JPEG images. Remove this file and upload it again so Bento can convert it.",
        "media_invalid_type",
        false,
      );
    }
    if (
      item.mimeType.startsWith("video/") &&
      item.mimeType !== "video/mp4" &&
      item.mimeType !== "video/quicktime"
    ) {
      throw new ProviderError("Instagram videos must be MP4 or MOV.", "media_invalid_type", false);
    }
    if (item.mimeType === "application/pdf") {
      throw new ProviderError(
        "Instagram does not accept PDF uploads.",
        "media_invalid_type",
        false,
      );
    }
  }

  if (media.length === 1) {
    const first = media[0];
    const params = buildInstagramMediaParams(body, first, settings);
    params.set("access_token", token);
    const created = await providerJson(
      `${graphUrl}/${userId}/media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
      },
      "instagram",
    );
    const containerId = mediaReceiptId(created.data.id, "instagram");
    return { id: containerId, pending: true };
  }

  const childIds: string[] = [];
  for (const item of media) {
    const childParams = new URLSearchParams({
      access_token: token,
      is_carousel_item: "true",
    });
    if (item.mimeType.startsWith("video/")) {
      childParams.set("media_type", "VIDEO");
      childParams.set("video_url", item.url);
    } else {
      childParams.set("image_url", item.url);
    }
    const child = await providerJson(
      `${graphUrl}/${userId}/media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: childParams,
      },
      "instagram",
    );
    const childId = mediaReceiptId(child.data.id, "instagram");
    childIds.push(childId);
  }

  const created = await providerJson(
    `${graphUrl}/${userId}/media`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        access_token: token,
        media_type: "CAROUSEL",
        children: childIds.join(","),
        caption: body,
        ...(settings.isAiGenerated === true ? { is_ai_generated: "true" } : {}),
      }),
    },
    "instagram",
  );
  const containerId = mediaReceiptId(created.data.id, "instagram");
  return { id: containerId, pending: true };
}

async function finishInstagram(
  userId: string,
  containerId: string,
  token: string,
  graphUrl = "https://graph.instagram.com/v25.0",
) {
  const statusResult = await providerJson(
    `${graphUrl}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`,
    { method: "GET" },
    "instagram",
  );
  const status = String(
    statusResult.data.status_code || statusResult.data.status || "",
  ).toUpperCase();
  if (status === "ERROR" || status === "EXPIRED") {
    throw new ProviderError(
      "Instagram could not process this media.",
      `container_${status.toLowerCase()}`,
      false,
    );
  }
  if (status === "PUBLISHED") {
    // The provider accepted a previous write, but its post ID was not saved.
    // A container ID is not a post ID. Do not submit this container again.
    throw new ProviderError(
      "Instagram confirms this post was published, but its link could not be recovered. Check your profile before taking further action.",
      "outcome_unknown",
      false,
    );
  }
  if (status !== "FINISHED") {
    return { id: containerId, pending: true };
  }
  const published = await providerJson(
    `${graphUrl}/${userId}/media_publish`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: token, creation_id: containerId }),
    },
    "instagram",
    true,
  );
  const id = publicationId(published.data.id, "instagram");
  // Instagram can publish successfully while dropping the caption or tags.
  // Keep its real media ID, but never report that partial result as complete.
  const issue = published.data.config_issue || published.data.caption_add_on_attachment_status;
  return {
    id,
    ...(issue
      ? {
          incomplete:
            issue === "CAPTION_NOT_ATTACHED"
              ? "Instagram published the media without its caption. Edit the existing post in Instagram; do not repost it automatically."
              : issue === "USER_TAGGING_FAILURE"
                ? "Instagram published the media without its user tags. Review the existing post in Instagram before taking further action."
                : "Instagram published the media with a missing caption add-on or other requested content. Review the existing post in Instagram before taking further action.",
        }
      : {}),
  };
}

export async function publishFacebook(
  pageId: string,
  token: string,
  body: string,
  media: SchedulerMedia[],
) {
  assertPhotoBatch("facebook", media);
  const first = media.length === 1 ? media[0] : undefined;
  const isVideo = first?.mimeType.startsWith("video/");
  const path = first ? (isVideo ? "videos" : "photos") : "feed";
  const params = new URLSearchParams({ access_token: token });
  if (media.length > 1) {
    // Stage unpublished photos. Only the final feed request makes them public.
    for (const [index, item] of media.entries()) {
      const photo = await providerJson(
        `https://graph.facebook.com/v25.0/${pageId}/photos`,
        {
          method: "POST",
          body: new URLSearchParams({ access_token: token, published: "false", url: item.url }),
        },
        "facebook",
      );
      const photoId = mediaReceiptId(photo.data.id, "facebook");
      params.set(`attached_media[${index}]`, JSON.stringify({ media_fbid: photoId }));
    }
  }
  if (first) params.set(isVideo ? "file_url" : "url", first.url);
  params.set(first ? (isVideo ? "description" : "caption") : "message", body);
  const result = await providerJson(
    `https://graph.facebook.com/v25.0/${pageId}/${path}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    },
    "facebook",
    true,
  );
  const id = publicationId(result.data.post_id || result.data.id, "facebook");
  return { id, url: id ? `https://www.facebook.com/${id.replace("_", "/posts/")}` : undefined };
}

function sequenceCheckpoint(target: any) {
  return async (progress: SocialPublishProgress) => {
    const root = progress.completed[0];
    const { data, error } = await (supabaseAdmin as any)
      .from("social_post_targets")
      .update({
        publish_progress: progress,
        ...(root ? { remote_post_id: root.id, remote_post_url: root.url || null } : {}),
      })
      .eq("id", target.id)
      .eq("idempotency_key", target.idempotency_key)
      .eq("status", "publishing")
      .select("id")
      .maybeSingle();
    if (error || !data) throw new Error("Publishing progress could not be saved.");
    target.publish_progress = progress;
    if (root) {
      target.remote_post_id = root.id;
      target.remote_post_url = root.url;
    }
  };
}

export async function publishLinkedIn(
  author: string,
  token: string,
  body: string,
  media: SchedulerMedia[],
  settings: Record<string, unknown> = {},
  target: any = {},
): Promise<PublishResult> {
  const commentError = linkedInFirstCommentError(settings);
  if (commentError) throw new ProviderError(commentError, "comment_invalid", false);
  const firstComment =
    typeof settings.firstComment === "string" ? settings.firstComment.trim() : "";
  if (firstComment) {
    if (!target.connection?.scopes?.includes(LINKEDIN_COMMENT_SCOPE))
      throw new ProviderError(
        "Reconnect LinkedIn with comment access before publishing a first comment.",
        "comment_scope_required",
        false,
      );
    return runSocialPublishSequence(
      target.publish_progress,
      [
        () => publishLinkedIn(author, token, body, media),
        async (original) => {
          const { data, response } = await providerJson(
            `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(original!.id)}/comments`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                "X-Restli-Protocol-Version": "2.0.0",
                "LinkedIn-Version": process.env.LINKEDIN_API_VERSION?.trim() || "202606",
              },
              body: JSON.stringify({
                actor: author,
                object: original!.id,
                message: { text: firstComment },
              }),
            },
            "linkedin",
            true,
          );
          return { id: publicationId(response.headers.get("x-restli-id") || data.id, "linkedin") };
        },
      ],
      sequenceCheckpoint(target),
    );
  }

  const version = process.env.LINKEDIN_API_VERSION?.trim() || "202606";
  const linkedInHeaders = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "X-Restli-Protocol-Version": "2.0.0",
    "LinkedIn-Version": version,
  };
  const images = media.filter((item) => item.mimeType.startsWith("image/"));
  const videos = media.filter((item) => item.mimeType.startsWith("video/"));
  const documents = media.filter(
    (item) =>
      item.mimeType === "application/pdf" ||
      item.mimeType === "application/msword" ||
      item.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      item.mimeType === "application/vnd.ms-powerpoint" ||
      item.mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  );

  if (images.length && videos.length) {
    throw new ProviderError(
      "LinkedIn cannot mix images and video in one post. Schedule them separately.",
      "media_mix_unsupported",
      false,
    );
  }
  if (documents.length && (images.length || videos.length)) {
    throw new ProviderError(
      "LinkedIn document posts cannot include images or video.",
      "media_mix_unsupported",
      false,
    );
  }
  if (videos.length > 1) {
    throw new ProviderError("LinkedIn accepts one video per post.", "media_limit", false);
  }
  if (documents.length > 1) {
    throw new ProviderError("LinkedIn accepts one document per post.", "media_limit", false);
  }
  if (images.length > LINKEDIN_IMAGE_MAX_COUNT) {
    throw new ProviderError(
      `LinkedIn accepts up to ${LINKEDIN_IMAGE_MAX_COUNT} images per post.`,
      "media_limit",
      false,
    );
  }

  let content: Record<string, unknown> | undefined;
  if (images.length === 1) {
    const imageUrn = await uploadLinkedInImage(author, images[0], linkedInHeaders);
    content = { media: { id: imageUrn, altText: images[0].name } };
  } else if (images.length >= 2) {
    const uploaded = [];
    for (const image of images) {
      uploaded.push({
        id: await uploadLinkedInImage(author, image, linkedInHeaders),
        altText: image.name,
      });
    }
    content = { multiImage: { images: uploaded } };
  } else if (videos.length === 1) {
    const videoUrn = await uploadLinkedInVideo(author, videos[0], linkedInHeaders);
    content = { media: { id: videoUrn, title: videos[0].name.slice(0, 200) } };
  } else if (documents.length === 1) {
    const documentUrn = await uploadLinkedInDocument(author, documents[0], linkedInHeaders);
    content = { media: { id: documentUrn, title: documents[0].name.slice(0, 200) } };
  }

  const { data, response } = await providerJson(
    "https://api.linkedin.com/rest/posts",
    {
      method: "POST",
      headers: linkedInHeaders,
      body: JSON.stringify({
        author,
        commentary: body,
        visibility: "PUBLIC",
        distribution: {
          feedDistribution: "MAIN_FEED",
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
        ...(content ? { content } : {}),
      }),
    },
    "linkedin",
    true,
  );
  const id = publicationId(response.headers.get("x-restli-id") || data.id, "linkedin");
  return {
    id,
    url: id ? `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}` : undefined,
  };
}

async function downloadLinkedInMedia(
  item: SchedulerMedia,
  maxBytes: number,
  allowedMimeTypes: readonly string[],
  timeoutMs: number,
) {
  try {
    return await downloadProviderMedia(item.url, {
      maxBytes,
      allowedMimeTypes,
      timeoutMs,
      fetcher: schedulerMediaFetcher(item),
      ...(item.mimeType.startsWith("image/") && item.mimeType !== "image/gif"
        ? {
            optimizeImage: {
              beforeTransform: () => reserveProviderUsage("image_transformations"),
              images: globalThis.__env__?.IMAGES,
              mimeType: item.mimeType,
            },
          }
        : {}),
    });
  } catch (error) {
    if (error instanceof ProviderMediaDownloadError) {
      if (error.code === "invalid_type") {
        throw new ProviderError(
          "This media format is not supported by LinkedIn. Remove it and upload a supported file.",
          "media_invalid_type",
          false,
        );
      }
      throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
    }
    throw error;
  }
}

function schedulerMediaFetcher(item: SchedulerMedia): typeof fetch {
  const bucket = globalThis.__env__?.MEDIA_BUCKET;
  const key = validateMediaObjectKey(item.key);
  if (!bucket || !key || !/^users\/[^/]+\//.test(key)) return fetch;
  // Read the immutable original directly. Avoid CDN cache tees and HTTP body
  // timeouts while slowly sending a video to the destination one segment at a time.
  return async (_input, init) => {
    const requestedRange = new Headers(init?.headers).get("range")?.match(/^bytes=(\d+)-$/);
    const offset = requestedRange ? Number(requestedRange[1]) : 0;
    const object = await bucket.get(key, offset ? { range: { offset } } : undefined);
    return object
      ? new Response(object.body, {
          status: offset ? 206 : 200,
          headers: {
            "content-type": object.httpMetadata?.contentType || item.mimeType,
            "content-length": String(offset ? object.size - offset : object.size),
            ...(offset
              ? { "content-range": `bytes ${offset}-${object.size - 1}/${object.size}` }
              : {}),
          },
        })
      : new Response(null, { status: 404 });
  };
}

async function uploadLinkedInImage(
  author: string,
  image: SchedulerMedia,
  linkedInHeaders: Record<string, string>,
) {
  const initialized = await providerJson(
    "https://api.linkedin.com/rest/images?action=initializeUpload",
    {
      method: "POST",
      headers: linkedInHeaders,
      body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
    },
    "linkedin",
  );
  const uploadUrl = String(initialized.data.value?.uploadUrl || "");
  const imageUrn = String(initialized.data.value?.image || "");
  if (!uploadUrl || !imageUrn) {
    throw new ProviderError("LinkedIn did not open an image upload.", "invalid_response", false);
  }
  const downloaded = await downloadLinkedInMedia(
    image,
    LINKEDIN_IMAGE_MAX_BYTES,
    ["image/jpeg", "image/png", "image/gif"],
    60_000,
  );
  await providerBinaryPut(uploadUrl, downloaded.bytes, downloaded.mimeType || image.mimeType);
  return imageUrn;
}

async function waitForLinkedInAsset(
  kind: "videos" | "documents",
  urn: string,
  linkedInHeaders: Record<string, string>,
) {
  const url = `https://api.linkedin.com/rest/${kind}/${encodeURIComponent(urn)}`;
  for (let attempt = 0; attempt < 45; attempt += 1) {
    const { data } = await providerJson(
      url,
      { method: "GET", headers: linkedInHeaders },
      "linkedin",
    );
    const status = String(data.status || "").toUpperCase();
    if (status === "AVAILABLE") return;
    if (status === "PROCESSING_FAILED") {
      throw new ProviderError(
        `LinkedIn could not process this ${kind === "videos" ? "video" : "document"}.`,
        "media_processing_failed",
        false,
      );
    }
    await sleep(2_000);
  }
  throw new ProviderError(
    "LinkedIn is still processing this media. Try again in a minute.",
    "media_processing",
    true,
  );
}

async function uploadLinkedInVideo(
  author: string,
  video: SchedulerMedia,
  linkedInHeaders: Record<string, string>,
) {
  const downloaded = await openProviderMedia(video.url, {
    maxBytes: LINKEDIN_VIDEO_MAX_BYTES,
    allowedMimeTypes: ["video/mp4", "video/quicktime"],
    timeoutMs: 30 * 60_000,
    fetcher: schedulerMediaFetcher(video),
  });
  try {
    const initialized = await providerJson(
      "https://api.linkedin.com/rest/videos?action=initializeUpload",
      {
        method: "POST",
        headers: linkedInHeaders,
        body: JSON.stringify({
          initializeUploadRequest: {
            owner: author,
            fileSizeBytes: downloaded.totalBytes,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }),
      },
      "linkedin",
    );
    const value = initialized.data.value || {};
    const videoUrn = String(value.video || "");
    const uploadToken = String(value.uploadToken || "");
    const instructions = Array.isArray(value.uploadInstructions) ? value.uploadInstructions : [];
    if (!videoUrn || !instructions.length) {
      throw new ProviderError("LinkedIn did not open a video upload.", "invalid_response", false);
    }

    const uploadedPartIds: string[] = [];
    // Validate the complete provider upload plan before sending any bytes.
    let expectedOffset = 0;
    for (const instruction of instructions) {
      const firstByte = Number(instruction.firstByte);
      const lastByte = Number(instruction.lastByte);
      const uploadUrl = String(instruction.uploadUrl || "");
      if (
        !uploadUrl ||
        !Number.isSafeInteger(firstByte) ||
        !Number.isSafeInteger(lastByte) ||
        firstByte !== expectedOffset ||
        lastByte < firstByte ||
        lastByte >= downloaded.totalBytes ||
        lastByte - firstByte + 1 > LINKEDIN_VIDEO_PART_BYTES
      ) {
        throw new ProviderError(
          "LinkedIn returned an invalid video upload plan.",
          "invalid_response",
          false,
        );
      }
      expectedOffset = lastByte + 1;
    }
    if (expectedOffset !== downloaded.totalBytes)
      throw new ProviderError(
        "LinkedIn returned an incomplete video upload plan.",
        "invalid_response",
        false,
      );
    let partIndex = 0;
    for await (const part of providerMediaChunks(
      downloaded.body,
      downloaded.totalBytes,
      instructions.map(
        (instruction: any) => Number(instruction.lastByte) - Number(instruction.firstByte) + 1,
      ),
    )) {
      const instruction = instructions[partIndex++];
      if (part.byteLength !== Number(instruction.lastByte) - Number(instruction.firstByte) + 1)
        throw new ProviderError(
          "LinkedIn returned an unsupported video upload plan.",
          "invalid_response",
          false,
        );
      const uploadUrl = String(instruction.uploadUrl);
      const uploaded = await providerBinaryPut(uploadUrl, part, "application/octet-stream");
      if (!uploaded.etag) {
        throw new ProviderError(
          "LinkedIn did not acknowledge a video upload part.",
          "invalid_response",
          true,
        );
      }
      uploadedPartIds.push(uploaded.etag);
    }

    await providerJson(
      "https://api.linkedin.com/rest/videos?action=finalizeUpload",
      {
        method: "POST",
        headers: linkedInHeaders,
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: videoUrn,
            uploadToken,
            uploadedPartIds,
          },
        }),
      },
      "linkedin",
    );
    await waitForLinkedInAsset("videos", videoUrn, linkedInHeaders);
    return videoUrn;
  } finally {
    await downloaded.cancel();
  }
}

async function uploadLinkedInDocument(
  author: string,
  document: SchedulerMedia,
  linkedInHeaders: Record<string, string>,
) {
  const downloaded = await downloadLinkedInMedia(
    document,
    LINKEDIN_DOCUMENT_MAX_BYTES,
    [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
    120_000,
  );
  const initialized = await providerJson(
    "https://api.linkedin.com/rest/documents?action=initializeUpload",
    {
      method: "POST",
      headers: linkedInHeaders,
      body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
    },
    "linkedin",
  );
  const uploadUrl = String(initialized.data.value?.uploadUrl || "");
  const documentUrn = String(initialized.data.value?.document || "");
  if (!uploadUrl || !documentUrn) {
    throw new ProviderError("LinkedIn did not open a document upload.", "invalid_response", false);
  }
  await providerBinaryPut(
    uploadUrl,
    downloaded.bytes,
    downloaded.mimeType || document.mimeType || "application/pdf",
  );
  await waitForLinkedInAsset("documents", documentUrn, linkedInHeaders);
  return documentUrn;
}

async function downloadXMedia(
  item: SchedulerMedia,
  maxBytes: number,
  allowedMimeTypes: readonly string[],
  timeoutMs: number,
) {
  try {
    return await downloadProviderMedia(item.url, {
      maxBytes,
      allowedMimeTypes,
      timeoutMs,
      fetcher: schedulerMediaFetcher(item),
      ...(item.mimeType.startsWith("image/") && item.mimeType !== "image/gif"
        ? {
            optimizeImage: {
              beforeTransform: () => reserveProviderUsage("image_transformations"),
              images: globalThis.__env__?.IMAGES,
              mimeType: item.mimeType,
            },
          }
        : {}),
    });
  } catch (error) {
    if (error instanceof ProviderMediaDownloadError) {
      if (error.code === "invalid_type") {
        throw new ProviderError(
          "This media format is not supported by X. Remove it and upload a supported file.",
          "media_invalid_type",
          false,
        );
      }
      if (error.code === "too_large") {
        throw new ProviderError(
          `This media could not fit X's ${Math.round(maxBytes / 1024 / 1024)} MB limit at high quality. Choose a smaller file.`,
          "media_too_large",
          false,
        );
      }
      throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
    }
    throw error;
  }
}

async function xMediaFormPost(
  token: string,
  fields: Record<string, string>,
  file?: { bytes: Uint8Array; mimeType: string; filename: string; fieldName?: string },
  url = "https://api.x.com/2/media/upload",
) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  if (file) {
    form.append(
      file.fieldName || "media",
      new Blob([Uint8Array.from(file.bytes)], { type: file.mimeType }),
      file.filename,
    );
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  const text = await response.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 500) };
  }
  if (!response.ok || data.errors?.length) {
    const message =
      data.detail ||
      data.title ||
      data.errors?.[0]?.detail ||
      data.errors?.[0]?.message ||
      data.error?.message ||
      `X media upload failed with HTTP ${response.status}`;
    throw new ProviderError(
      String(message).slice(0, 500),
      String(data.errors?.[0]?.type || data.type || response.status),
      response.status === 429 || response.status >= 500,
      response.status,
      parseRetryAfterSeconds(response.headers.get("retry-after")),
    );
  }
  return data;
}

async function waitForXMediaProcessing(token: string, mediaId: string) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(
      `https://api.x.com/2/media/upload?command=STATUS&media_id=${encodeURIComponent(mediaId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
      },
    );
    const text = await response.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!response.ok) {
      throw new ProviderError(
        data.detail || data.title || "X could not report media processing status.",
        String(response.status),
        response.status === 429 || response.status >= 500,
        response.status,
      );
    }
    const info = data.data?.processing_info || data.processing_info;
    if (!info || !info.state)
      throw new ProviderError(
        "X has not confirmed that the media finished processing. Bento will retry before publishing.",
        "media_processing_unconfirmed",
        true,
      );
    const state = String(info.state || "");
    if (state === "succeeded") return;
    if (state === "failed") {
      throw new ProviderError("X could not process this media.", "media_processing_failed", false);
    }
    const waitSeconds = Math.max(1, Number(info.check_after_secs) || 2);
    await sleep(waitSeconds * 1_000);
  }
  throw new ProviderError(
    "X is still processing this media. Try again in a minute.",
    "media_processing",
    true,
  );
}

async function uploadXMediaSimple(
  token: string,
  item: SchedulerMedia,
  category: "tweet_image" | "tweet_gif",
) {
  const maxBytes = category === "tweet_gif" ? X_GIF_MAX_BYTES : X_IMAGE_MAX_BYTES;
  const allowed =
    category === "tweet_gif"
      ? (["image/gif"] as const)
      : (["image/jpeg", "image/png", "image/webp", "image/gif"] as const);
  const downloaded = await downloadXMedia(item, maxBytes, allowed, 60_000);
  const mimeType = downloaded.mimeType || item.mimeType;
  const data = await xMediaFormPost(
    token,
    {
      media_category: category,
      media_type: mimeType,
    },
    {
      bytes: downloaded.bytes,
      mimeType,
      filename: item.name || (category === "tweet_gif" ? "media.gif" : "media.jpg"),
    },
  );
  const mediaId = mediaReceiptId(data.data?.id || data.id || data.media_id_string, "twitter");
  const processing = data.data?.processing_info || data.processing_info;
  if (processing) await waitForXMediaProcessing(token, mediaId);
  return mediaId;
}

export async function uploadXMediaChunked(
  token: string,
  item: SchedulerMedia,
  category: "tweet_video" | "tweet_gif",
) {
  const isGif = category === "tweet_gif";
  let downloaded: Awaited<ReturnType<typeof openProviderMedia>>;
  try {
    downloaded = await openProviderMedia(item.url, {
      maxBytes: isGif ? X_GIF_MAX_BYTES : X_VIDEO_MAX_BYTES,
      allowedMimeTypes: isGif ? ["image/gif"] : ["video/mp4", "video/quicktime"],
      timeoutMs: 30 * 60_000,
      fetcher: schedulerMediaFetcher(item),
    });
  } catch (error) {
    if (error instanceof ProviderMediaDownloadError)
      throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
    throw error;
  }
  try {
    const { mimeType, totalBytes } = downloaded;
    const { data: init } = await providerJson(
      "https://api.x.com/2/media/upload/initialize",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          media_type: mimeType,
          total_bytes: totalBytes,
          media_category: category,
        }),
      },
      "twitter",
    );
    const mediaId = mediaReceiptId(init.data?.id || init.id || init.media_id_string, "twitter");

    let segmentIndex = 0;
    for await (const chunk of providerMediaChunks(
      downloaded.body,
      totalBytes,
      X_MEDIA_CHUNK_BYTES,
    )) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          await xMediaFormPost(
            token,
            {
              segment_index: String(segmentIndex),
            },
            {
              bytes: chunk,
              mimeType: "application/octet-stream",
              filename: `chunk-${segmentIndex}`,
              fieldName: "media",
            },
            `https://api.x.com/2/media/upload/${encodeURIComponent(mediaId)}/append`,
          );
          break;
        } catch (error) {
          // Re-sending a segment is safe; creating the final post is never retried here.
          const retryable =
            error instanceof ProviderError
              ? error.retryable
              : error instanceof TypeError ||
                (error instanceof DOMException &&
                  ["AbortError", "TimeoutError"].includes(error.name));
          if (!retryable || attempt >= 2) throw error;
          const delay =
            error instanceof ProviderError && error.retryAfterSeconds
              ? error.retryAfterSeconds * 1000
              : 250 * 2 ** attempt;
          if (delay > 30_000) throw error;
          await sleep(delay);
        }
      }
      segmentIndex += 1;
    }

    const { data: finalized } = await providerJson(
      `https://api.x.com/2/media/upload/${encodeURIComponent(mediaId)}/finalize`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      },
      "twitter",
    );
    const processing = finalized.data?.processing_info || finalized.processing_info;
    if (processing) await waitForXMediaProcessing(token, mediaId);
    return mediaId;
  } catch (error) {
    if (error instanceof ProviderMediaDownloadError)
      throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
    throw error;
  } finally {
    await downloaded.cancel();
  }
}

async function publishXArticle(
  token: string,
  title: string,
  body: string,
  settings: Record<string, unknown>,
  target: any,
) {
  let articleId = String(target.remote_post_id || "").replace(/^article-draft:/, "");
  if (!/^\d{1,19}$/.test(articleId)) {
    const article = settings.article == null ? null : xArticleDocument(settings.article);
    if (settings.article != null && !article)
      throw new ProviderError("The X Article content is invalid.", "article_invalid", false);
    const uploadedMedia: Record<string, string> = {};
    const images = article
      ? [
          article.cover,
          ...article.blocks.filter((block) => block.kind === "image").map((block) => block.media),
        ].filter((item): item is NonNullable<typeof item> => Boolean(item))
      : [];
    for (const item of images) {
      if (!uploadedMedia[item.key])
        uploadedMedia[item.key] = await uploadXMediaSimple(token, item, "tweet_image");
    }
    const draft = await providerJson(
      "https://api.x.com/2/articles/draft",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          content_state: xArticleContentState(body, article, uploadedMedia),
          ...(article?.cover
            ? {
                cover_media: {
                  media_category: "tweet_image",
                  media_id: uploadedMedia[article.cover.key],
                },
              }
            : {}),
        }),
      },
      "twitter",
    );
    articleId = String(draft.data.data?.id || "");
    if (!/^\d{1,19}$/.test(articleId)) {
      throw new ProviderError("X did not return an Article draft ID.", "invalid_response", false);
    }
    const { error } = await (supabaseAdmin as any)
      .from("social_post_targets")
      .update({ remote_post_id: `article-draft:${articleId}` })
      .eq("id", target.id);
    if (error) {
      throw new ProviderError(
        "The X Article draft was created, but Bento could not record its ID. Check X drafts before retrying.",
        "article_draft_unconfirmed",
        false,
      );
    }
  }
  try {
    const published = await providerJson(
      `https://api.x.com/2/articles/${articleId}/publish`,
      { method: "POST", headers: { Authorization: `Bearer ${token}` } },
      "twitter",
      true,
    );
    const id = String(published.data.data?.post_id || "");
    if (!/^\d{1,19}$/.test(id)) throw new Error("X did not confirm the Article post ID.");
    return { id, url: `https://x.com/i/web/status/${id}` };
  } catch {
    throw new ProviderError(
      "X Article publication was not confirmed. Check the Article in X before retrying.",
      "article_publish_unconfirmed",
      false,
    );
  }
}

export async function publishX(
  token: string,
  body: string,
  media: SchedulerMedia[],
  title: string,
  settings: Record<string, unknown>,
  target: any,
): Promise<PublishResult> {
  const threadError = xThreadError(body, settings);
  if (threadError) throw new ProviderError(threadError, "thread_invalid", false);
  const replies = xThreadReplies(settings);
  if (replies) {
    const communityError = xCommunityError(settings);
    if (communityError) throw new ProviderError(communityError, "community_invalid", false);
    return runSocialPublishSequence(
      target.publish_progress,
      [
        () => publishX(token, body, media, title, { ...settings, threadReplies: null }, target),
        ...replies.map((text) => async (previous?: { id: string }) => {
          const { data } = await providerJson(
            "https://api.x.com/2/tweets",
            {
              method: "POST",
              headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
              body: JSON.stringify({
                text: normalizeDashes(text),
                reply: { in_reply_to_tweet_id: previous!.id },
              }),
            },
            "twitter",
            true,
          );
          return { id: publicationId(data.data?.id || data.id, "twitter") };
        }),
      ],
      sequenceCheckpoint(target),
    );
  }
  const communityError = xCommunityError(settings);
  if (communityError) throw new ProviderError(communityError, "community_invalid", false);
  const community = xCommunityFromSettings(settings);
  const article = settings.kind === "article";
  if (body.length > X_LONG_POST_LIMIT) {
    throw new ProviderError("X allows up to 25,000 characters.", "text_limit", false);
  }
  if (article || xPostTextLength(body) > X_STANDARD_POST_LIMIT) {
    const capabilities = await fetchXAccountCapabilities(token, target.connection);
    if (article && !capabilities.canPublishArticles) {
      throw new ProviderError(
        "This X account is not eligible to publish Articles.",
        "article_subscription_required",
        false,
      );
    }
    if (!article && !capabilities.canPostLong) {
      throw new ProviderError(
        "This X account needs Premium to publish more than 280 characters.",
        "long_post_subscription_required",
        false,
      );
    }
  }
  if (article) {
    if (
      !title.trim() ||
      !body.trim() ||
      media.length ||
      (settings.article != null && xArticleDocumentError(settings.article))
    ) {
      throw new ProviderError(
        "X Articles need a title, text body, and valid Article content.",
        "article_invalid",
        false,
      );
    }
    return publishXArticle(token, title, body, settings, target);
  }
  const images = media.filter((item) => item.mimeType.startsWith("image/"));
  const videos = media.filter((item) => item.mimeType.startsWith("video/"));
  const gifs = images.filter((item) => item.mimeType === "image/gif");
  const stills = images.filter((item) => item.mimeType !== "image/gif");

  if (videos.length && images.length) {
    throw new ProviderError(
      "X cannot mix images and video in one post. Schedule them separately.",
      "media_mix_unsupported",
      false,
    );
  }
  if (videos.length > 1) {
    throw new ProviderError("X accepts one video per post.", "media_limit", false);
  }
  if (gifs.length && (stills.length || videos.length)) {
    throw new ProviderError(
      "X GIF posts cannot include other images or video.",
      "media_mix_unsupported",
      false,
    );
  }
  if (gifs.length > 1) {
    throw new ProviderError("X accepts one GIF per post.", "media_limit", false);
  }
  if (stills.length > X_IMAGE_MAX_COUNT) {
    throw new ProviderError(
      `X accepts up to ${X_IMAGE_MAX_COUNT} images per post.`,
      "media_limit",
      false,
    );
  }

  const mediaIds: string[] = [];
  if (videos.length === 1) {
    mediaIds.push(await uploadXMediaChunked(token, videos[0], "tweet_video"));
  } else if (gifs.length === 1) {
    // Small GIFs can use the simple upload; fall back to chunked for larger files.
    const gif = gifs[0];
    mediaIds.push(
      gif.size > 0 && gif.size <= X_IMAGE_MAX_BYTES
        ? await uploadXMediaSimple(token, gif, "tweet_gif")
        : await uploadXMediaChunked(token, gif, "tweet_gif"),
    );
  } else {
    for (const image of stills) {
      mediaIds.push(await uploadXMediaSimple(token, image, "tweet_image"));
    }
  }

  const payload: Record<string, unknown> = { text: body };
  if (mediaIds.length) payload.media = { media_ids: mediaIds };
  if (community) payload.community_id = xCommunityId(community.id);

  const result = await providerJson(
    "https://api.x.com/2/tweets",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    "twitter",
    true,
  );
  const id = publicationId(result.data.data?.id || result.data.id, "twitter");
  return { id, url: id ? `https://x.com/i/web/status/${id}` : undefined };
}

async function publishReddit(
  token: string,
  title: string,
  body: string,
  settings: Record<string, unknown>,
) {
  const community = String(settings.community || "")
    .trim()
    .replace(/^r\//i, "");
  const kind = String(settings.kind || "self") === "link" ? "link" : "self";
  const fields: Record<string, string> = {
    api_type: "json",
    kind,
    sr: community,
    title,
    resubmit: "true",
    sendreplies: "true",
  };
  if (kind === "link") fields.url = String(settings.url || "");
  else fields.text = body;
  if (settings.nsfw) fields.nsfw = "true";
  if (settings.spoiler) fields.spoiler = "true";

  const result = await providerJson(
    "https://oauth.reddit.com/api/submit",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": REDDIT_USER_AGENT,
      },
      body: new URLSearchParams(fields),
    },
    "reddit",
    true,
  );
  const errors = result.data.json?.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0];
    throw new ProviderError(
      String(Array.isArray(first) ? first[1] || first[0] : "Reddit rejected the post."),
      String(Array.isArray(first) ? first[0] || "reddit_error" : "reddit_error"),
      false,
    );
  }
  const id = publicationId(result.data.json?.data?.id || result.data.json?.data?.name, "reddit");
  const rawUrl = String(result.data.json?.data?.url || "");
  const url = rawUrl.startsWith("/") ? `https://www.reddit.com${rawUrl}` : rawUrl || undefined;
  return { id, url };
}

async function setYouTubeThumbnail(
  token: string,
  videoId: string,
  settings: Record<string, unknown>,
  format: YouTubePostFormat,
) {
  const thumbnail = parseSchedulerMediaSetting(settings.thumbnail);
  if (!thumbnail) {
    if (settings.thumbnail != null)
      throw new ProviderError(
        "YouTube thumbnail is invalid. Upload it again before publishing.",
        "invalid_content",
        false,
      );
    return true;
  }
  if (format === "short") {
    const response = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=processingDetails,status&id=${encodeURIComponent(videoId)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok)
      throw new ProviderError(
        "YouTube video processing could not be checked.",
        String(response.status),
        response.status === 404 || response.status === 429 || response.status >= 500,
        response.status,
      );
    const data = (await response.json()) as {
      items?: {
        processingDetails?: { processingStatus?: string };
        status?: { uploadStatus?: string };
      }[];
    };
    const video = data.items?.[0];
    if (
      ["failed", "terminated"].includes(video?.processingDetails?.processingStatus || "") ||
      ["failed", "rejected", "deleted"].includes(video?.status?.uploadStatus || "")
    )
      throw new ProviderError(
        "YouTube could not process this Short. Check it in YouTube Studio.",
        "processing_failed",
        false,
      );
    if (video?.processingDetails?.processingStatus !== "succeeded") return false;
  }
  let downloaded: Awaited<ReturnType<typeof downloadProviderMedia>>;
  try {
    downloaded = await downloadProviderMedia(thumbnail.url, {
      maxBytes: YOUTUBE_THUMBNAIL_MAX_BYTES,
      allowedMimeTypes: ["image/jpeg"],
      fetcher: schedulerMediaFetcher(thumbnail),
      optimizeImage: {
        beforeTransform: () => reserveProviderUsage("image_transformations"),
        images: globalThis.__env__?.IMAGES,
        mimeType: thumbnail.mimeType,
      },
    });
  } catch (error) {
    if (error instanceof ProviderMediaDownloadError) {
      throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
    }
    throw error;
  }
  const uploaded = await fetch(
    `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": downloaded.mimeType || thumbnail.mimeType,
      },
      body: new Blob([downloaded.bytes as BlobPart], {
        type: downloaded.mimeType || thumbnail.mimeType,
      }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!uploaded.ok) {
    const retryable = uploaded.status === 404 || uploaded.status === 429 || uploaded.status >= 500;
    throw new ProviderError(
      format === "short" && uploaded.status === 403
        ? "YouTube published the Short but rejected its thumbnail. Add it in YouTube Studio on a computer, or remove the thumbnail and retry this destination."
        : "YouTube accepted the video but rejected the custom thumbnail. Confirm the channel can upload thumbnails, then retry.",
      String(uploaded.status),
      retryable,
      uploaded.status,
    );
  }
  const receipt = (await uploaded.json().catch(() => null)) as {
    items?: Record<string, { url?: unknown }>[];
  } | null;
  if (
    !Array.isArray(receipt?.items) ||
    !receipt.items.some(
      (item) =>
        item &&
        typeof item === "object" &&
        Object.values(item).some((size) => size && typeof size.url === "string" && size.url.trim()),
    )
  ) {
    throw new ProviderError(
      "YouTube accepted the video but did not confirm its custom thumbnail. Bento will retry the thumbnail on the same video.",
      "thumbnail_unconfirmed",
      true,
    );
  }
  return true;
}

export async function publishYouTube(
  token: string,
  title: string,
  body: string,
  media: SchedulerMedia[],
  settings: Record<string, unknown>,
  target: any,
) {
  const existingId = String(target.remote_post_id || "");
  const format = resolvedYouTubeFormat(settings.youtubeFormat, null);
  const finishVideo = async (id: string) => {
    if (
      target.processing_started_at &&
      Date.now() - Date.parse(target.processing_started_at) > 24 * 60 * 60_000
    )
      throw new ProviderError(
        "YouTube did not finish processing within 24 hours. Check the video in Studio, then retry this destination.",
        "processing_timeout",
        false,
      );
    if (!(await setYouTubeThumbnail(token, id, settings, format))) return { id, pending: true };
    if (!(await finishYouTubeAttachments(token, id, settings, target)))
      return { id, pending: true };
    return { id, url: youtubePublishedUrl(id, format) };
  };
  if (existingId) return finishVideo(existingId);
  const contentError = validatePostForProviders(body, media, ["youtube"], title, {
    youtube: settings,
  }).youtube;
  if (contentError) throw new ProviderError(contentError, "invalid_content", false);
  const video = media.find((item) => item.mimeType.startsWith("video/"));
  if (!video) throw new ProviderError("YouTube needs a video.", "video_required", false);
  const description = youtubeDescriptionForUpload(body, settings);
  const db = supabaseAdmin as any;
  const chunkSize = 256 * 1024 * 8; // 2 MiB, multiple of 256 KiB
  let downloaded = await openProviderMedia(video.url, {
    maxBytes: socialMediaByteLimit("youtube", video.mimeType)!,
    allowedMimeTypes: SOCIAL_PROVIDER_DEFINITIONS.youtube.videoMimeTypes!,
    fetcher: schedulerMediaFetcher(video),
  }).catch((error) => {
    if (error instanceof ProviderMediaDownloadError)
      throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
    throw error;
  });
  const total = downloaded.totalBytes;
  let location = String(target.upload_session_url || "");
  let offset = 0;
  const checkpoint = async (values: Record<string, unknown>) => {
    const saved = await db
      .from("social_post_targets")
      .update({
        ...values,
        lease_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      })
      .eq("id", target.id)
      .eq("idempotency_key", target.idempotency_key);
    if (saved?.error)
      throw new ProviderError(
        "YouTube's upload progress could not be saved. Bento will retry.",
        "upload_checkpoint_failed",
        true,
      );
    // Error handling must preserve a video ID saved before thumbnail work fails.
    Object.assign(target, values);
  };
  const finish = async (response: Response) => {
    const result = (await response.json().catch(() => null)) as { id?: string } | null;
    const id = typeof result?.id === "string" ? result.id.trim() : "";
    if (!id)
      throw new ProviderError(
        "YouTube has not confirmed the completed video. Bento will check again.",
        "upload_incomplete",
        true,
      );
    await checkpoint({
      upload_session_url: null,
      upload_byte_offset: total,
      remote_post_id: id,
      remote_post_url: youtubePublishedUrl(id, format),
    });
    return finishVideo(id);
  };
  const validSessionUrl = (value: string) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        (url.hostname === "googleapis.com" || url.hostname.endsWith(".googleapis.com")) &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  };
  const acknowledgedOffset = (response: Response) => {
    const range = response.headers.get("range");
    if (!range) return 0;
    const match = range.match(/^bytes=0-(\d+)$/);
    const acknowledged = match ? Number(match[1]) + 1 : NaN;
    if (!Number.isSafeInteger(acknowledged) || acknowledged < 0 || acknowledged > total)
      throw new ProviderError(
        "YouTube returned invalid upload progress.",
        "upload_progress_invalid",
        true,
      );
    return acknowledged;
  };
  const rejectUpload = (response: Response) =>
    new ProviderError(
      "YouTube temporarily rejected the video upload. Bento will retry if the destination is available.",
      String(response.status),
      response.status === 408 || response.status === 429 || response.status >= 500,
      response.status,
      parseRetryAfterSeconds(response.headers.get("retry-after")),
    );
  try {
    if (location) {
      if (!validSessionUrl(location))
        throw new ProviderError(
          "YouTube's saved upload session is invalid.",
          "upload_session_invalid",
          false,
        );
      // The last chunk may have succeeded even when its response timed out.
      // Ask Google before resuming, including recovery of an already-created video.
      const status = await fetch(location, {
        method: "PUT",
        headers: { "Content-Length": "0", "Content-Range": `bytes */${total}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (status.ok) return await finish(status);
      if (status.status === 308) offset = acknowledgedOffset(status);
      else if (status.status === 404 || status.status === 410) {
        throw new ProviderError(
          "YouTube can no longer confirm the previous upload. Check your channel before creating another post to avoid a duplicate.",
          "upload_session_expired",
          false,
        );
      } else throw rejectUpload(status);
    }
    if (!location) {
      const metadata = youtubeUploadMetadata(title.trim(), description, settings);
      const uploadUrl = new URL("https://www.googleapis.com/upload/youtube/v3/videos");
      uploadUrl.searchParams.set("uploadType", "resumable");
      uploadUrl.searchParams.set("part", Object.keys(metadata).join(","));
      if (typeof settings.notifySubscribers === "boolean")
        uploadUrl.searchParams.set("notifySubscribers", String(settings.notifySubscribers));
      const initialized = await fetch(uploadUrl.toString(), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(total),
          "X-Upload-Content-Type": downloaded.mimeType,
        },
        body: JSON.stringify(metadata),
        signal: AbortSignal.timeout(30_000),
      });
      if (!initialized.ok) throw rejectUpload(initialized);
      location = initialized.headers.get("location") || "";
      if (!validSessionUrl(location))
        throw new ProviderError(
          "YouTube did not open a valid upload session.",
          "missing_location",
          false,
        );
      offset = 0;
      await checkpoint({ upload_session_url: location, upload_byte_offset: 0 });
    }
    if (offset >= total)
      throw new ProviderError(
        "YouTube is still confirming this video. Bento will check again.",
        "upload_incomplete",
        true,
      );
    if (offset) {
      await downloaded.cancel();
      downloaded = await openProviderMedia(video.url, {
        maxBytes: socialMediaByteLimit("youtube", video.mimeType)!,
        allowedMimeTypes: SOCIAL_PROVIDER_DEFINITIONS.youtube.videoMimeTypes!,
        fetcher: schedulerMediaFetcher(video),
        startByte: offset,
      });
      if (downloaded.totalBytes !== total)
        throw new ProviderError("The media changed during upload.", "media_changed", false);
    }
    let chunksUploaded = 0;
    for await (const chunk of providerMediaChunks(
      downloaded.body,
      total,
      chunkSize,
      offset,
      downloaded.bodyStartByte,
    )) {
      const end = offset + chunk.byteLength;
      const uploaded = await fetch(location, {
        method: "PUT",
        headers: {
          "Content-Length": String(chunk.byteLength),
          "Content-Type": downloaded.mimeType,
          "Content-Range": `bytes ${offset}-${end - 1}/${total}`,
        },
        body: chunk,
        signal: AbortSignal.timeout(120_000),
      });
      if (uploaded.status === 308) {
        const acknowledged = acknowledgedOffset(uploaded);
        if (acknowledged > end)
          throw new ProviderError(
            "YouTube returned invalid upload progress.",
            "upload_progress_invalid",
            true,
          );
        await checkpoint({ upload_session_url: location, upload_byte_offset: acknowledged });
        if (acknowledged !== end)
          throw new ProviderError(
            "YouTube did not receive the full segment. Bento will resume automatically.",
            "upload_interrupted",
            true,
          );
        offset = acknowledged;
        chunksUploaded += 1;
        // Bound CPU and subrequests per Worker invocation, then resume the same upload.
        if (chunksUploaded >= 16) return { id: "", pending: true };
        continue;
      }
      if (!uploaded.ok) throw rejectUpload(uploaded);
      if (end !== total)
        throw new ProviderError(
          "YouTube reported completion before the whole video was uploaded. Check the video in YouTube Studio before retrying.",
          "upload_completion_unconfirmed",
          false,
        );
      return await finish(uploaded);
    }
    throw new ProviderError(
      "YouTube upload did not complete. Bento will check again.",
      "upload_incomplete",
      true,
    );
  } catch (error) {
    if (error instanceof ProviderMediaDownloadError)
      throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
    throw error;
  } finally {
    await downloaded.cancel();
  }
}

async function fetchTikTokCreatorInfo(token: string) {
  const result = await providerJson(
    "https://open.tiktokapis.com/v2/post/publish/creator_info/query/",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: "{}",
    },
    "tiktok",
  );
  const creator = result.data.data || {};
  return {
    username: String(creator.creator_username || ""),
    nickname: String(creator.creator_nickname || creator.creator_username || "TikTok creator"),
    avatarUrl: creator.creator_avatar_url ? String(creator.creator_avatar_url) : null,
    privacyLevelOptions: Array.isArray(creator.privacy_level_options)
      ? creator.privacy_level_options.map(String)
      : [],
    commentDisabled: Boolean(creator.comment_disabled),
    duetDisabled: Boolean(creator.duet_disabled),
    stitchDisabled: Boolean(creator.stitch_disabled),
    maxVideoPostDurationSec: Number(creator.max_video_post_duration_sec || 0),
  };
}

export function tiktokDirectPostAudited() {
  return process.env.TIKTOK_DIRECT_POST_AUDITED === "true";
}

export function tiktokPrivacyOptionsForAudit(options: string[], audited: boolean) {
  return audited ? options : options.filter((option) => option === "SELF_ONLY");
}

export async function loadTikTokCreatorInfo(connection: any) {
  const creator = await fetchTikTokCreatorInfo(await accessTokenForConnection(connection));
  const directPostAudited = tiktokDirectPostAudited();
  return {
    connectionId: String(connection.id),
    ...creator,
    directPostAudited,
    privacyLevelOptions: tiktokPrivacyOptionsForAudit(
      creator.privacyLevelOptions,
      directPostAudited,
    ),
  };
}

const RETRYABLE_TIKTOK_FAILURES = new Set(["internal", "video_pull_failed", "photo_pull_failed"]);

export function buildTikTokPostInfo(
  body: string,
  settings: Record<string, unknown> = {},
  creator: { commentDisabled: boolean; duetDisabled: boolean; stitchDisabled: boolean },
) {
  return {
    title: body,
    privacy_level: String(settings.privacyLevel || ""),
    disable_duet: creator.duetDisabled || Boolean(settings.disableDuet),
    disable_comment: creator.commentDisabled || Boolean(settings.disableComment),
    disable_stitch: creator.stitchDisabled || Boolean(settings.disableStitch),
    video_cover_timestamp_ms: tiktokCoverTimestampMs(settings),
    brand_content_toggle: Boolean(settings.brandContentToggle),
    brand_organic_toggle: Boolean(settings.brandOrganicToggle),
    is_aigc: Boolean(settings.isAigc),
  };
}

export function buildTikTokPhotoPostRequest(
  body: string,
  media: SchedulerMedia[],
  settings: Record<string, unknown>,
  creator: { commentDisabled: boolean },
) {
  return {
    post_mode: "DIRECT_POST",
    media_type: "PHOTO",
    post_info: {
      description: body,
      privacy_level: String(settings.privacyLevel || ""),
      disable_comment: creator.commentDisabled || Boolean(settings.disableComment),
      auto_add_music: Boolean(settings.autoAddMusic),
      brand_content_toggle: Boolean(settings.brandContentToggle),
      brand_organic_toggle: Boolean(settings.brandOrganicToggle),
    },
    source_info: {
      source: "PULL_FROM_URL",
      photo_cover_index: 0,
      photo_images: media.map((item) => item.url),
    },
    is_aigc: Boolean(settings.isAigc),
  };
}

export async function publishTikTok(
  token: string,
  body: string,
  media: SchedulerMedia[],
  settings: any,
) {
  const video = media.find((item) => item.mimeType.startsWith("video/"));
  if (!media.length)
    throw new ProviderError("TikTok needs an image or video.", "media_required", false);
  if (media.length > TIKTOK_IMAGE_MAX_COUNT)
    throw new ProviderError(
      `TikTok accepts up to ${TIKTOK_IMAGE_MAX_COUNT} photos per post.`,
      "media_limit",
      false,
    );
  if (video && media.length !== 1)
    throw new ProviderError(
      "TikTok cannot mix images and video in one post.",
      "invalid_media",
      false,
    );
  if (!video && media.some((item) => !item.mimeType.startsWith("image/")))
    throw new ProviderError("TikTok photo posts need images only.", "invalid_media", false);
  const creator = await fetchTikTokCreatorInfo(token);
  const allowed = creator.privacyLevelOptions;
  const requested = String(settings?.privacyLevel || "");
  if (!tiktokDirectPostAudited() && requested && requested !== "SELF_ONLY") {
    throw new ProviderError(
      "Public TikTok publishing requires the separate Content Posting API Direct Post audit. Until it is approved, use a private TikTok account and Only me (SELF_ONLY).",
      "tiktok_direct_post_audit_required",
      false,
    );
  }
  if (!requested || !allowed.includes(requested)) {
    throw new ProviderError(
      allowed.length
        ? `TikTok only allows these privacy options for this account right now: ${allowed.join(", ")}. Sandbox / unaudited apps usually require Only me (SELF_ONLY), and the TikTok account must be private.`
        : "Choose a TikTok privacy setting before publishing.",
      "privacy_required",
      false,
    );
  }
  const duration = Number(settings?.videoDurationSeconds);
  if (
    video &&
    Number.isFinite(duration) &&
    creator.maxVideoPostDurationSec > 0 &&
    duration > creator.maxVideoPostDurationSec
  ) {
    throw new ProviderError(
      `This TikTok account accepts videos up to ${creator.maxVideoPostDurationSec} seconds.`,
      "video_duration_too_long",
      false,
    );
  }
  const brandContent = Boolean(settings?.brandContentToggle);
  const brandOrganic = Boolean(settings?.brandOrganicToggle);
  if (settings?.commercialContent && !brandContent && !brandOrganic) {
    throw new ProviderError(
      "Choose whether the TikTok post promotes your brand, another brand, or both.",
      "commercial_content_type_required",
      false,
    );
  }
  if (brandContent && requested === "SELF_ONLY") {
    throw new ProviderError(
      "TikTok branded content cannot use Only me privacy.",
      "branded_content_privacy",
      false,
    );
  }
  const result = await providerJson(
    video
      ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
      : "https://open.tiktokapis.com/v2/post/publish/content/init/",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(
        video
          ? {
              post_info: buildTikTokPostInfo(body, settings, creator),
              source_info: { source: "PULL_FROM_URL", video_url: video.url },
            }
          : buildTikTokPhotoPostRequest(body, media, settings, creator),
      ),
    },
    "tiktok",
    true,
  );
  const id = publicationId(result.data.data?.publish_id, "tiktok");
  return { id, pending: true };
}

class TikTokPhotoSizeFailure extends ProviderError {
  constructor() {
    super(
      "TikTok rejected the photo dimensions. Retry the failed destination to prepare 1080p copies.",
      "picture_size_check_failed",
      false,
    );
  }
}

async function finishTikTok(publishId: string, token: string): Promise<PublishResult> {
  const result = await providerJson(
    "https://open.tiktokapis.com/v2/post/publish/status/fetch/",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ publish_id: publishId }),
    },
    "tiktok",
  );
  const status = String(result.data.data?.status || "").toUpperCase();
  if (status === "FAILED") {
    const reason = String(result.data.data?.fail_reason || "TikTok could not publish this post.");
    if (reason === "picture_size_check_failed") throw new TikTokPhotoSizeFailure();
    throw new ProviderError(
      reason,
      reason || "publish_failed",
      RETRYABLE_TIKTOK_FAILURES.has(reason),
    );
  }
  if (status !== "PUBLISH_COMPLETE") return { id: publishId, pending: true };
  const publicIds = result.data.data?.publicaly_available_post_id;
  const id = String(Array.isArray(publicIds) && publicIds[0] ? publicIds[0] : publishId);
  return { id };
}

export function tiktokRetryRemotePostId(
  provider: SocialProvider,
  isStatusCheck: boolean,
  errorCode: string,
  remotePostId: string | null,
) {
  return provider === "tiktok" && isStatusCheck && RETRYABLE_TIKTOK_FAILURES.has(errorCode)
    ? null
    : remotePostId;
}

export async function accessTokenForConnection(
  connection: any,
  options: { forceRefresh?: boolean } = {},
) {
  if (
    ["twitter", "youtube", "tiktok", "linkedin", "reddit", "threads"].includes(connection.provider)
  ) {
    return withSocialTokenRefresh(connection, refreshConnectionToken, options.forceRefresh);
  }
  if (
    !connection.access_token ||
    connection.status === "revoked" ||
    options.forceRefresh ||
    (connection.token_expires_at && Date.parse(connection.token_expires_at) <= Date.now())
  ) {
    throw new ProviderError(
      "Reconnect this account to restore access.",
      "reconnect_required",
      false,
      401,
    );
  }
  return decryptServerSecret(connection.access_token, "social");
}

async function persistRefreshedToken(connection: any, values: Record<string, unknown>) {
  const { data, error } = await (supabaseAdmin as any)
    .from("social_connections")
    .update({
      ...values,
      last_refreshed_at: new Date().toISOString(),
      status: "active",
      // X OAuth renewal must not erase a separate webhook setup error.
      ...(connection.provider !== "twitter" ||
      connection.reauth_required ||
      connection.status === "expired"
        ? { last_error: null }
        : {}),
      reauth_required: false,
      provider_error_code: null,
      // Preserve webhook/permission health; only clear an authentication failure.
      ...(connection.status === "expired" ? { connection_health: "healthy" } : {}),
    })
    .eq("id", connection.id)
    .eq("token_refresh_lease_id", connection.token_refresh_lease_id)
    .eq("access_token", connection.access_token)
    .neq("status", "revoked")
    .select("id")
    .maybeSingle();
  if (error || !data)
    throw new ProviderError(
      "Renewed access could not be saved. Retrying shortly.",
      "refresh_save_failed",
      true,
      503,
    );
}

async function refreshConnectionToken(connection: any) {
  const current = await decryptServerSecret(connection.access_token, "social");
  const provider = connection.provider as SocialProvider;
  if (provider === "threads") {
    const url = new URL("https://graph.threads.net/refresh_access_token");
    url.searchParams.set("grant_type", "th_refresh_token");
    url.searchParams.set("access_token", current);
    const refreshed = await providerJson(
      url.toString(),
      { method: "GET", signal: AbortSignal.timeout(20_000) },
      provider,
    );
    const nextAccessToken = String(refreshed.data.access_token || "");
    if (!nextAccessToken)
      throw new ProviderError("Threads did not refresh this connection.", "refresh_failed", false);
    const expiresIn = Number(refreshed.data.expires_in || 5_184_000);
    await persistRefreshedToken(connection, {
      access_token: await encryptServerSecret(nextAccessToken, "social"),
      token_expires_at: new Date(Date.now() + expiresIn * 1_000).toISOString(),
    });
    return nextAccessToken;
  }

  if (!connection.refresh_token) {
    throw new ProviderError(
      "This connection expired. Reconnect it before publishing.",
      "refresh_token_missing",
      false,
      401,
    );
  }

  const refreshToken = await decryptServerSecret(connection.refresh_token, "social");
  let endpoint = "";
  const fields: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  };
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  if (provider === "youtube") {
    endpoint = "https://oauth2.googleapis.com/token";
    fields.client_id = process.env.GOOGLE_YOUTUBE_CLIENT_ID?.trim() || "";
    fields.client_secret = process.env.GOOGLE_YOUTUBE_CLIENT_SECRET?.trim() || "";
  } else if (provider === "twitter") {
    endpoint = "https://api.x.com/2/oauth2/token";
    const clientId = process.env.X_CLIENT_ID?.trim() || "";
    const clientSecret = process.env.X_CLIENT_SECRET?.trim() || "";
    if (!clientId || !clientSecret) {
      throw new ProviderError(
        "Bento's X provider credentials are incomplete.",
        "provider_not_configured",
        false,
      );
    }
    headers.Authorization = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
  } else if (provider === "tiktok") {
    endpoint = "https://open.tiktokapis.com/v2/oauth/token/";
    fields.client_key = process.env.TIKTOK_CLIENT_KEY?.trim() || "";
    fields.client_secret = process.env.TIKTOK_CLIENT_SECRET?.trim() || "";
  } else if (provider === "linkedin") {
    endpoint = "https://www.linkedin.com/oauth/v2/accessToken";
    fields.client_id = process.env.LINKEDIN_CLIENT_ID?.trim() || "";
    fields.client_secret = process.env.LINKEDIN_CLIENT_SECRET?.trim() || "";
  } else if (provider === "reddit") {
    endpoint = "https://www.reddit.com/api/v1/access_token";
    const clientId = process.env.REDDIT_CLIENT_ID?.trim() || "";
    const clientSecret = process.env.REDDIT_CLIENT_SECRET?.trim() || "";
    if (!clientId || !clientSecret) {
      throw new ProviderError(
        "Bento's Reddit provider credentials are incomplete.",
        "provider_not_configured",
        false,
      );
    }
    headers.Authorization = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
    headers["User-Agent"] = REDDIT_USER_AGENT;
  } else {
    throw new ProviderError(
      "This connection expired. Reconnect it before publishing.",
      "reconnect_required",
      false,
      401,
    );
  }
  if (Object.values(fields).some((value) => !value)) {
    throw new ProviderError(
      "Bento's provider credentials are incomplete.",
      "provider_not_configured",
      false,
    );
  }
  const refreshed = await providerJson(
    endpoint,
    {
      method: "POST",
      headers,
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(20_000),
    },
    provider,
  );
  const nextAccessToken = String(refreshed.data.access_token || "");
  if (!nextAccessToken)
    throw new ProviderError(
      "The provider did not refresh this connection.",
      "refresh_failed",
      false,
    );
  const nextRefreshToken = String(refreshed.data.refresh_token || refreshToken);
  const expiresIn = Number(refreshed.data.expires_in || 3_600);
  await persistRefreshedToken(connection, {
    access_token: await encryptServerSecret(nextAccessToken, "social"),
    refresh_token: await encryptServerSecret(nextRefreshToken, "social"),
    token_expires_at: new Date(Date.now() + expiresIn * 1_000).toISOString(),
  });
  return nextAccessToken;
}

function redditCommunityFromListing(value: any): RedditCommunity | null {
  const name = String(value?.display_name || "").trim();
  if (!name) return null;
  const submissionType = String(value?.submission_type || "any");
  return {
    name,
    title: String(value?.title || name).trim() || name,
    subscribers: Number.isFinite(Number(value?.subscribers)) ? Number(value.subscribers) : null,
    submissionType: submissionType === "link" || submissionType === "self" ? submissionType : "any",
    over18: Boolean(value?.over18),
  };
}

export async function loadRedditCommunities(connection: any): Promise<RedditCommunity[]> {
  const token = await accessTokenForConnection(connection);
  const result = await providerJson(
    "https://oauth.reddit.com/subreddits/mine/subscriber?limit=100&raw_json=1",
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "User-Agent": REDDIT_USER_AGENT,
      },
    },
    "reddit",
  );
  return (Array.isArray(result.data?.data?.children) ? result.data.data.children : [])
    .map((item: any) => redditCommunityFromListing(item?.data))
    .filter((item: RedditCommunity | null): item is RedditCommunity => Boolean(item))
    .sort((left: RedditCommunity, right: RedditCommunity) => left.name.localeCompare(right.name));
}

export async function preflightRedditCommunity(
  connection: any,
  community: string,
  kind: "self" | "link",
) {
  const normalized = community.replace(/^r\//i, "").trim();
  const token = await accessTokenForConnection(connection);
  const result = await providerJson(
    `https://oauth.reddit.com/r/${encodeURIComponent(normalized)}/about?raw_json=1`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "User-Agent": REDDIT_USER_AGENT,
      },
    },
    "reddit",
  );
  const communityInfo = redditCommunityFromListing(result.data?.data);
  if (!communityInfo || communityInfo.name.toLowerCase() !== normalized.toLowerCase()) {
    throw new ProviderError(
      "That Reddit community could not be found.",
      "community_not_found",
      false,
    );
  }
  if (communityInfo.submissionType !== "any" && communityInfo.submissionType !== kind) {
    const allowed = communityInfo.submissionType === "self" ? "text posts" : "link posts";
    throw new ProviderError(
      `r/${communityInfo.name} only accepts ${allowed}.`,
      "post_type_not_allowed",
      false,
    );
  }
  if (
    result.data?.data?.restrict_posting &&
    !result.data?.data?.user_is_contributor &&
    !result.data?.data?.user_is_moderator
  ) {
    throw new ProviderError(
      `r/${communityInfo.name} only allows approved users to post.`,
      "posting_restricted",
      false,
    );
  }
  return communityInfo;
}

async function publish(
  provider: SocialProvider,
  connection: any,
  post: any,
  target: any,
): Promise<PublishResult> {
  // Saved drafts and legacy queue entries must pass the same content checks as
  // the composer before any upload or publication can omit part of the post.
  if (
    typeof post.body !== "string" ||
    !Array.isArray(post.media) ||
    post.media.some((item: unknown) => !schedulerMediaSchema.safeParse(item).success)
  )
    throw new ProviderError(
      "This post contains invalid text or media. Edit it before publishing.",
      "invalid_content",
      false,
    );
  let media = post.media as SchedulerMedia[];
  let settings = target.provider_settings || {};
  if (
    typeof settings !== "object" ||
    Array.isArray(settings) ||
    ["bodyOverride", "titleOverride", "description"].some(
      (key) => settings[key] != null && typeof settings[key] !== "string",
    )
  )
    throw new ProviderError(
      "This post contains invalid platform text. Edit it before publishing.",
      "invalid_content",
      false,
    );
  const copy = targetPostCopy(post, settings);
  const contentError = validatePostForProviders(
    copy.body,
    media,
    [provider],
    copy.title || "",
    { [provider]: settings },
    undefined,
    tiktokDirectPostAudited(),
    "delivery",
  )[provider];
  if (contentError) throw new ProviderError(contentError, "invalid_content", false);
  if (socialProviderUsesMock(provider)) {
    return { id: `staging-${target.id}` };
  }
  if (provider === "instagram" && settings.reelAudio != null) {
    const reelAudio = instagramReelAudioFor(media, settings.reelAudio);
    if (!reelAudio)
      throw new ProviderError(
        "Apply the audio mix to the selected Reel video.",
        "invalid_reel_audio",
        false,
      );
    media = [reelAudio.video];
  }
  if (["instagram", "facebook", "threads", "tiktok"].includes(provider)) {
    try {
      // Prepare sequentially so carousels never buffer several originals at once.
      const prepared: SchedulerMedia[] = [];
      for (const item of media)
        prepared.push(
          item.mimeType.startsWith("image/")
            ? await prepareSocialImageUrl(
                item,
                socialMediaByteLimit(provider, item.mimeType)!,
                ["image/jpeg"],
                provider === "tiktok" ? provider : undefined,
              )
            : item,
        );
      media = prepared;
      const cover = parseSchedulerMediaSetting(settings.cover);
      if (provider === "instagram" && cover)
        settings = {
          ...settings,
          cover: await prepareSocialImageUrl(cover, 8 * 1024 * 1024, ["image/jpeg"]),
        };
    } catch (error) {
      if (error instanceof ProviderMediaDownloadError)
        throw new ProviderError(error.message, `media_${error.code}`, error.retryable);
      throw error;
    }
  }
  const { body, title } = targetPostCopy(post, target.provider_settings || {}, provider, media);
  if (provider === "instagram" && settings.catalogAudio != null) {
    if (!instagramCatalogAudioFor(media, connection.id, settings.catalogAudio))
      throw new ProviderError(
        "Choose audio for this Reel again.",
        "invalid_instagram_audio",
        false,
      );
    const audio = await publishingInstagramAudioAuthorization(connection);
    return publishInstagram(
      audio.userId,
      audio.token,
      body,
      media,
      settings,
      INSTAGRAM_AUDIO_GRAPH_URL,
    );
  }
  const token = await accessTokenForConnection(connection);
  if (provider === "threads")
    return publishThreads(connection.provider_user_id, token, body, media);
  if (provider === "instagram")
    return publishInstagram(connection.provider_user_id, token, body, media, settings);
  if (provider === "facebook")
    return publishFacebook(connection.provider_user_id, token, body, media);
  if (provider === "linkedin")
    return publishLinkedIn(connection.provider_user_id, token, body, media, settings, target);
  if (provider === "twitter")
    return publishX(token, body, media, title || "", target.provider_settings || {}, target);
  if (provider === "youtube")
    return publishYouTube(token, title || "", body, media, target.provider_settings || {}, target);
  if (provider === "reddit")
    return publishReddit(token, title || "", body, target.provider_settings || {});
  if (provider === "tiktok") return publishTikTok(token, body, media, target.provider_settings);
  throw new ProviderError("This provider is not supported.", "unsupported_provider", false);
}

export function targetPostCopy(
  post: { body: string; title?: string | null },
  settings: Record<string, unknown>,
  provider?: SocialProvider,
  media: SchedulerMedia[] = [],
) {
  const source = normalizeDashes(
    typeof settings.bodyOverride === "string" ? settings.bodyOverride : post.body,
  );
  const titleSource =
    typeof settings.titleOverride === "string" ? settings.titleOverride : post.title;
  return {
    body:
      provider && !(provider === "facebook" && media.length)
        ? renderSocialMentions(source, provider, settings.mentions)
        : source,
    title: typeof titleSource === "string" ? normalizeDashes(titleSource) : titleSource,
  };
}

async function publishingInstagramAudioAuthorization(connection: { id: string; user_id: string }) {
  const authorization = await instagramAudioAuthorization(connection.user_id, connection.id);
  if (!authorization)
    throw new ProviderError(
      "Reconnect Instagram audio through Facebook and retry this Reel.",
      "instagram_audio_grant_expired",
      false,
    );
  return authorization;
}

async function finishPendingPublish(
  provider: SocialProvider,
  connection: any,
  target: any,
): Promise<PublishResult> {
  const remoteId = String(target.remote_post_id || "");
  if (!remoteId)
    throw new ProviderError("The provider processing ID is missing.", "missing_remote_id", false);
  if (provider === "instagram" && target.provider_settings?.catalogAudio != null) {
    const audio = await publishingInstagramAudioAuthorization(connection);
    return finishInstagram(audio.userId, remoteId, audio.token, INSTAGRAM_AUDIO_GRAPH_URL);
  }
  const token = await accessTokenForConnection(connection);
  if (provider === "instagram")
    return finishInstagram(connection.provider_user_id, remoteId, token);
  if (provider === "threads") {
    const body = remoteId.startsWith(THREADS_CHILDREN)
      ? targetPostCopy(target.post, target.provider_settings || {}, provider).body
      : "";
    return finishThreads(connection.provider_user_id, remoteId, token, body);
  }
  if (provider === "tiktok") return finishTikTok(remoteId, token);
  throw new ProviderError(
    "This provider does not use asynchronous publishing.",
    "invalid_state",
    false,
  );
}

export async function processSocialPublishMessage(message: SocialPublishMessage) {
  const db = supabaseAdmin as any;
  const { data: target, error } = await db
    .from("social_post_targets")
    .select(`*, post:social_posts(*), connection:social_connections(${SOCIAL_CONNECTION_COLUMNS})`)
    .eq("id", message.targetId)
    .eq("idempotency_key", message.idempotencyKey)
    .maybeSingle();
  if (error) throw error;
  if (
    !target ||
    target.status !== "queued" ||
    target.post?.cancelled_at ||
    target.post?.status === "cancelled"
  )
    return;

  const ownerPlan = await getPlan(String(target.post.user_id));
  if (!planHasEntitlement(ownerPlan, "postScheduler")) {
    await db
      .from("social_post_targets")
      .update({
        status: "cancelled",
        lease_expires_at: null,
        next_attempt_at: null,
        last_error_code: "plan_unavailable",
        last_error_message: "This post was cancelled when the creator moved to Free.",
      })
      .eq("post_id", target.post_id)
      .in("status", ["pending", "queued", "retrying", "processing"]);
    await db
      .from("social_posts")
      .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
      .eq("id", target.post_id);
    return;
  }

  let isStatusCheck =
    Boolean(target.remote_post_id) &&
    (["instagram", "threads", "tiktok"] as SocialProvider[]).includes(target.provider);
  const isResumableUpload =
    target.provider === "youtube" && Boolean(target.upload_session_url || target.remote_post_id);
  const attempt = Number(target.attempt_count || 0) + 1;
  const started = Date.now();
  if (isStatusCheck && !target.processing_started_at)
    target.processing_started_at = new Date(started).toISOString();
  const { data: claimed, error: claimError } = await db
    .from("social_post_targets")
    .update({
      status: "publishing",
      attempt_count: attempt,
      ...(isStatusCheck ? { processing_started_at: target.processing_started_at } : {}),
    })
    .eq("id", target.id)
    .eq("idempotency_key", message.idempotencyKey)
    .eq("status", "queued")
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return;
  await db
    .from("social_publish_attempts")
    .insert({ target_id: target.id, attempt, outcome: "started" });
  try {
    const processingStartedAt = Date.parse(target.processing_started_at || "");
    if (
      isStatusCheck &&
      Number.isFinite(processingStartedAt) &&
      started - processingStartedAt > 24 * 60 * 60_000
    ) {
      throw new ProviderError(
        "The social network did not finish processing this post within 24 hours. You can retry this destination from the scheduler.",
        "processing_timeout",
        false,
      );
    }
    // Manual retries retain old receipts to avoid duplicates. Only resubmit when
    // TikTok explicitly confirms the previous photo job failed its size check.
    let result: PublishResult | undefined;
    if (isStatusCheck) {
      try {
        result = await finishPendingPublish(target.provider, target.connection, target);
      } catch (error) {
        if (
          target.provider !== "tiktok" ||
          !target.retry_started_at ||
          attempt !== 1 ||
          !(error instanceof TikTokPhotoSizeFailure) ||
          !target.post.media?.length ||
          !target.post.media.every((item: SchedulerMedia) => item.mimeType.startsWith("image/"))
        )
          throw error;
        target.remote_post_id = null;
        isStatusCheck = false;
      }
    }
    result ??= await withProviderBudgetWorkspace(target.connection.user_id, () =>
      publish(target.provider, target.connection, target.post, target),
    );
    // Only YouTube can safely resume without a post ID: its durable upload
    // session is the receipt until Google finishes the last chunk.
    if (!(result.pending && target.provider === "youtube" && target.upload_session_url))
      publicationId(result.id, target.provider);
    // Keep an accepted receipt even if the following database write fails.
    if (result.id) target.remote_post_id = result.id;
    if (result.url) target.remote_post_url = result.url;
    if (result.incomplete)
      throw new ProviderError(result.incomplete, "published_incomplete", false);
    if (result.pending) {
      const saved = await db
        .from("social_post_targets")
        .update({
          status: "processing",
          attempt_count:
            isStatusCheck || isResumableUpload ? Number(target.attempt_count || 0) : attempt,
          remote_post_id: result.id || target.remote_post_id || null,
          processing_started_at: target.processing_started_at || new Date(started).toISOString(),
          next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
          lease_expires_at: null,
          last_error_code: null,
          last_error_message: null,
        })
        .eq("id", target.id)
        .eq("idempotency_key", message.idempotencyKey)
        .select("id")
        .maybeSingle();
      if (saved.error || !saved.data) throw unconfirmedPublication(target.provider);
      await db.from("social_publish_attempts").insert({
        target_id: target.id,
        attempt,
        outcome: "submitted",
        duration_ms: Date.now() - started,
      });
      return;
    }
    const publishedAt = new Date().toISOString();
    const saved = await db
      .from("social_post_targets")
      .update({
        status: "published",
        remote_post_id: result.id,
        remote_post_url: result.url || null,
        published_at: publishedAt,
        next_attempt_at: null,
        lease_expires_at: null,
        last_error_code: null,
        last_error_message: null,
      })
      .eq("id", target.id)
      .eq("idempotency_key", message.idempotencyKey)
      .select("id")
      .maybeSingle();
    if (saved.error || !saved.data) throw unconfirmedPublication(target.provider);
    try {
      await activateScheduledInstagramAutoDm({
        ...target,
        status: "published",
        remote_post_id: result.id,
        published_at: publishedAt,
      });
      await activateScheduledPostAutoDm({
        ...target,
        status: "published",
        remote_post_id: result.id,
        published_at: publishedAt,
      });
    } catch (activationError) {
      // Reconciliation retries activation without republishing the post.
      console.error("[scheduled-auto-dm] activation failed", activationError);
    }
    await db.from("social_publish_attempts").insert({
      target_id: target.id,
      attempt,
      outcome: "published",
      duration_ms: Date.now() - started,
    });
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || /aborted|timeout/i.test(error.message));
    let providerError =
      error instanceof ProviderError
        ? error
        : timedOut
          ? new ProviderError(
              "Publishing timed out before the provider confirmed the result.",
              "outcome_unknown",
              false,
            )
          : new ProviderError("Publishing failed unexpectedly.", "unexpected", true);

    if (
      target.provider === "instagram" &&
      target.provider_settings?.catalogAudio != null &&
      (providerError.status === 401 || needsSocialReconnect(providerError))
    ) {
      providerError = new ProviderError(
        "Reconnect Instagram audio through Facebook and retry this Reel.",
        "instagram_audio_grant_expired",
        false,
      );
    }
    // A rejected request is safe to retry after renewing access. Never repeat an unknown-outcome write.
    if (providerError.status === 401 && !needsSocialReconnect(providerError)) {
      try {
        await accessTokenForConnection(target.connection, { forceRefresh: true });
        providerError = new ProviderError(
          "Account access renewed. Retrying the post.",
          "access_renewed",
          true,
          503,
          30,
        );
      } catch (refreshError) {
        providerError =
          refreshError instanceof ProviderError
            ? refreshError
            : new ProviderError(
                "Account access could not be renewed yet. Retrying shortly.",
                "refresh_unavailable",
                true,
                503,
              );
      }
    }

    const requiresReview = [
      "upload_session_expired",
      "upload_completion_unconfirmed",
      "published_incomplete",
    ].includes(providerError.code);
    if (providerError.code === "outcome_unknown" || requiresReview || timedOut) {
      await db
        .from("social_post_targets")
        .update({
          status: "outcome_unknown",
          remote_post_id: target.remote_post_id || null,
          remote_post_url: target.remote_post_url || null,
          next_attempt_at: requiresReview ? null : new Date(Date.now() + 5 * 60_000).toISOString(),
          lease_expires_at: null,
          last_error_code: requiresReview ? providerError.code : "outcome_unknown",
          last_error_message: providerError.message,
          last_reconcile_at: new Date().toISOString(),
        })
        .eq("id", target.id)
        .eq("idempotency_key", message.idempotencyKey);
      await db.from("social_publish_attempts").insert({
        target_id: target.id,
        attempt,
        outcome: "outcome_unknown",
        response_status: providerError.status || null,
        error_code: providerError.code,
        error_message: providerError.message,
        duration_ms: Date.now() - started,
      });
    } else {
      const canRetry = providerError.retryable && attempt < 5;
      await db
        .from("social_post_targets")
        .update({
          status: canRetry ? "retrying" : "failed",
          failure_notification_pending: !canRetry,
          remote_post_id: canRetry
            ? tiktokRetryRemotePostId(
                target.provider,
                isStatusCheck,
                providerError.code,
                target.remote_post_id,
              )
            : target.remote_post_id,
          next_attempt_at: canRetry
            ? new Date(
                Date.now() +
                  socialRetryDelaySeconds(attempt, providerError.retryAfterSeconds) * 1_000,
              ).toISOString()
            : null,
          lease_expires_at: null,
          last_error_code: providerError.code,
          last_error_message: providerError.message,
        })
        .eq("id", target.id);
      await db.from("social_publish_attempts").insert({
        target_id: target.id,
        attempt,
        outcome: canRetry ? "retrying" : "failed",
        response_status: providerError.status || null,
        error_code: providerError.code,
        error_message: providerError.message,
        duration_ms: Date.now() - started,
      });
      if (!canRetry) {
        await notifySocialPublishFailure(target, providerError.message);
      }
    }
    if (needsSocialReconnect(providerError)) {
      const { data: expired } = await db
        .from("social_connections")
        .update({
          status: "expired",
          reauth_required: true,
          connection_health: "action_required",
          last_error: socialReconnectMessage(target.provider, providerError),
          provider_error_code: providerError.providerCode,
        })
        .eq("id", target.connection_id)
        .eq("access_token", target.connection.access_token)
        .neq("status", "revoked")
        .select("id")
        .maybeSingle();
      if (expired) await notifySocialConnectionExpired(target);
    }
  } finally {
    await refreshSocialPostStatus(target.post_id);
  }
}

async function refreshSocialPostStatus(postId: string) {
  const db = supabaseAdmin as any;
  const { data: targets } = await db
    .from("social_post_targets")
    .select("status")
    .eq("post_id", postId);
  const statuses = (targets || []).map((target: any) => target.status);
  if (!statuses.length) return;
  const status = deriveSocialPostStatus(statuses);
  if (!status) return;
  await db
    .from("social_posts")
    .update({
      status,
      ...(status === "published" ? { published_at: new Date().toISOString() } : {}),
    })
    .eq("id", postId);
}

async function creatorIdentityForWorkspace(workspaceId: string) {
  const db = supabaseAdmin as any;
  const { data: membership, error: membershipError } = await db
    .from("workspace_memberships")
    .select("auth_user_id")
    .eq("workspace_id", workspaceId)
    .eq("role", "owner")
    .eq("status", "active")
    .maybeSingle();
  if (membershipError) throw new Error(membershipError.message);
  // Workspace IDs are not authentication IDs. Missing ownership must never
  // fall back to an unrelated or former account with a matching identifier.
  if (!membership?.auth_user_id) return null;
  const { data, error } = await db.auth.admin.getUserById(membership.auth_user_id);
  if (error) throw error;
  if (!data?.user?.email) return null;
  return { authUserId: membership.auth_user_id, email: data.user.email };
}

async function notifySocialPublishFailure(target: any, reason: string) {
  try {
    const creator = await creatorIdentityForWorkspace(String(target.post.user_id));
    if (!creator) return;
    const providerName =
      SOCIAL_PROVIDER_DEFINITIONS[target.provider as SocialProvider]?.name || target.provider;
    const notification = await enqueueEmail({
      eventKey: `social-publish-failed:${target.id}:${target.idempotency_key}`,
      eventType: "social_publish_failed",
      category: "transactional",
      recipientEmail: creator.email,
      userId: creator.authUserId,
      payload: {
        workspaceId: target.post.user_id,
        provider: providerName,
        postTitle: String(target.post?.title || "Your scheduled post").slice(0, 160),
        reason,
        schedulerUrl: "/post-scheduler",
      },
      immediate: true,
    });
    if (notification) {
      const { error } = await (supabaseAdmin as any)
        .from("social_post_targets")
        .update({ failure_notification_pending: false })
        .eq("id", target.id)
        .eq("idempotency_key", target.idempotency_key);
      if (error) throw error;
    }
  } catch (error) {
    // The minute cron retries enqueueing; publishing must never repeat for an email failure.
    console.error("[social] could not enqueue failure email", error);
  }
}

async function notifySocialConnectionExpired(target: any) {
  const creator = await creatorIdentityForWorkspace(String(target.post.user_id));
  if (!creator) return;
  const providerName =
    SOCIAL_PROVIDER_DEFINITIONS[target.provider as SocialProvider]?.name || target.provider;
  await enqueueEmail({
    eventKey: `social-connection-expired:${target.connection_id}:${new Date().toISOString().slice(0, 10)}`,
    eventType: "social_connection_expired",
    category: "transactional",
    recipientEmail: creator.email,
    userId: creator.authUserId,
    payload: {
      workspaceId: target.post.user_id,
      provider: providerName,
      schedulerUrl: "/post-scheduler",
    },
    immediate: true,
  });
}

export function socialPublishQueueBinding(provider: SocialProvider) {
  switch (provider) {
    case "instagram":
    case "facebook":
    case "threads":
      return "SOCIAL_PUBLISH_QUEUE_META";
    case "linkedin":
      return "SOCIAL_PUBLISH_QUEUE_LINKEDIN";
    case "twitter":
      return "SOCIAL_PUBLISH_QUEUE_X";
    case "tiktok":
      return "SOCIAL_PUBLISH_QUEUE_TIKTOK";
    case "youtube":
      return "SOCIAL_PUBLISH_QUEUE_YOUTUBE";
    case "reddit":
      return "SOCIAL_PUBLISH_QUEUE_REDDIT";
    default:
      return "SOCIAL_PUBLISH_QUEUE";
  }
}

function queueFromEnv(
  env: unknown,
  provider: SocialProvider,
): Queue<SocialPublishMessage> | undefined {
  const bindings = (env || {}) as Record<string, Queue<SocialPublishMessage> | undefined>;
  const binding = socialPublishQueueBinding(provider);
  return bindings[binding] || bindings.SOCIAL_PUBLISH_QUEUE;
}

export async function reconcileSocialFailureNotifications() {
  const { data, error } = await (supabaseAdmin as any)
    .from("social_post_targets")
    .select("id,idempotency_key,provider,last_error_message,post:social_posts(user_id,title)")
    .eq("status", "failed")
    .eq("failure_notification_pending", true)
    .order("updated_at", { ascending: true })
    .limit(25);
  if (error) throw error;
  for (const target of data || []) {
    await notifySocialPublishFailure(
      target,
      target.last_error_message || "The destination could not publish this post.",
    );
  }
  return (data || []).length;
}

export async function relaySocialOutbox(env?: unknown) {
  const db = supabaseAdmin as any;
  await db.rpc("repair_social_outbox_events");
  const { data, error } = await db.rpc("claim_social_outbox_events", {
    p_limit: 50,
    p_lease_seconds: 300,
  });
  if (error) throw error;
  const events = data || [];
  const delivered: string[] = [];
  for (const event of events) {
    const provider = String(event.provider) as SocialProvider;
    const queue = queueFromEnv(env ?? globalThis.__env__, provider);
    if (!queue) continue;
    try {
      await queue.send({
        kind: "social_publish",
        targetId: event.target_id,
        idempotencyKey: event.idempotency_key,
      });
      delivered.push(event.outbox_id);
    } catch (sendError) {
      await db
        .from("social_outbox_events")
        .update({
          status: "pending",
          available_at: new Date(Date.now() + 60_000).toISOString(),
          last_error: sendError instanceof Error ? sendError.message : "queue_send_failed",
        })
        .eq("id", event.outbox_id);
    }
  }
  if (delivered.length) {
    await db.rpc("mark_social_outbox_delivered", { p_outbox_ids: delivered });
  }
  return { claimed: events.length, delivered: delivered.length };
}

export async function auditSocialConnections(now = new Date()) {
  const db = supabaseAdmin as any;
  const cutoff = new Date(now.getTime() + 5 * 60_000).toISOString();
  const threadsCutoff = new Date(now.getTime() + 3 * 86400_000).toISOString();
  const checkCutoff = new Date(now.getTime() - 15 * 60_000).toISOString();
  const { data, error } = await db
    .from("social_connections")
    .select(
      "id,user_id,provider,provider_user_id,access_token,refresh_token,token_expires_at,status,last_error,reauth_required,provider_error_code",
    )
    .in("provider", ["twitter", "youtube", "tiktok", "linkedin", "reddit", "threads"])
    .in("status", ["active", "expired"])
    // Older releases marked failures without preserving a provider error code.
    // Give those records a bounded recovery attempt. Confirmed rejections are
    // recorded below and excluded from subsequent audits until OAuth reconnect.
    .or("reauth_required.eq.false,and(status.eq.expired,provider_error_code.is.null)")
    .or(
      `status.eq.expired,token_expires_at.lt.${cutoff},and(provider.eq.threads,token_expires_at.lt.${threadsCutoff})`,
    )
    .or(`last_health_check_at.is.null,last_health_check_at.lt.${checkCutoff}`)
    .order("last_health_check_at", { ascending: true, nullsFirst: true })
    .limit(40);
  if (error) throw new Error("Unable to load social connections for health checks.");
  const result = { checked: 0, refreshed: 0, expired: 0, skipped: 0 };
  for (const connection of data || []) {
    result.checked += 1;
    await db
      .from("social_connections")
      .update({ last_health_check_at: now.toISOString() })
      .eq("id", connection.id);
    try {
      const before = connection.access_token;
      await accessTokenForConnection(connection);
      if (connection.access_token !== before) result.refreshed += 1;
      else result.skipped += 1;
    } catch (refreshError) {
      // Rate limits, provider outages, configuration errors and a busy refresh lease
      // must not disconnect an account or repeatedly tell its owner to reconnect.
      if (!needsSocialReconnect(refreshError)) {
        console.warn("[social] token renewal deferred", {
          connectionId: connection.id,
          provider: connection.provider,
          code:
            refreshError instanceof ProviderError
              ? refreshError.providerCode
              : "refresh_unavailable",
          status: refreshError instanceof ProviderError ? refreshError.status : undefined,
        });
        result.skipped += 1;
        continue;
      }
      const authError = refreshError as ProviderError;
      const { data: expired, error: expireError } = await db
        .from("social_connections")
        .update({
          status: "expired",
          reauth_required: true,
          connection_health: "action_required",
          last_error: socialReconnectMessage(connection.provider, authError),
          provider_error_code: authError.providerCode,
        })
        .eq("id", connection.id)
        .eq("access_token", connection.access_token)
        .neq("status", "revoked")
        .select("id")
        .maybeSingle();
      if (expireError || !expired) {
        result.skipped += 1;
        continue;
      }
      result.expired += 1;
      console.warn("[social] token renewal requires reconnect", {
        connectionId: connection.id,
        provider: connection.provider,
        code: authError.providerCode,
        status: authError.status,
      });
      // A diagnostic retry must not send a second disconnect notification.
      if (connection.reauth_required) continue;
      const creator = await creatorIdentityForWorkspace(String(connection.user_id));
      if (creator)
        await enqueueEmail({
          eventKey: `social-connection-expired:${connection.id}:${now.toISOString().slice(0, 10)}`,
          eventType: "social_connection_expired",
          category: "transactional",
          recipientEmail: creator.email,
          userId: creator.authUserId,
          payload: {
            workspaceId: connection.user_id,
            provider:
              SOCIAL_PROVIDER_DEFINITIONS[connection.provider as SocialProvider]?.name ||
              connection.provider,
            schedulerUrl: "/post-scheduler",
          },
        });
    }
  }
  return result;
}

export async function enqueueDueSocialPosts(queue?: Queue<SocialPublishMessage>, env?: unknown) {
  const runtimeEnv = env ?? globalThis.__env__;
  try {
    await reconcileScheduledInstagramAutoDms();
  } catch (error) {
    console.error("[scheduled-auto-dm] reconciliation failed", error);
  }
  try {
    await reconcileScheduledPostAutoDms();
  } catch (error) {
    console.error("[scheduled-post-auto-dm] reconciliation failed", error);
  }
  await reconcileSocialFailureNotifications().catch((error) =>
    console.error("[social] failure email reconciliation", error),
  );
  const outbox = await relaySocialOutbox(runtimeEnv);
  const bindings = (runtimeEnv || {}) as Record<string, Queue<SocialPublishMessage> | undefined>;
  if (!queue && !bindings.SOCIAL_PUBLISH_QUEUE) {
    return { configured: false, queued: 0, outbox };
  }
  const db = supabaseAdmin as any;
  const { error: recoveryError } = await db.rpc("recover_interrupted_social_targets");
  if (recoveryError) throw recoveryError;
  const { data, error } = await db.rpc("claim_due_social_targets", {
    claim_limit: 50,
    lease_seconds: 300,
  });
  if (error) throw error;
  const targets = data || [];
  const released: string[] = [];
  for (const target of targets) {
    const { data: row } = await db
      .from("social_post_targets")
      .select("id, provider, idempotency_key")
      .eq("id", target.target_id)
      .maybeSingle();
    const provider = (row?.provider || "instagram") as SocialProvider;
    const providerQueue =
      queueFromEnv(runtimeEnv, provider) || (queue as Queue<SocialPublishMessage> | undefined);
    if (!providerQueue) {
      released.push(target.target_id);
      continue;
    }
    try {
      await providerQueue.send({
        kind: "social_publish",
        targetId: target.target_id,
        idempotencyKey: target.idempotency_key,
      });
    } catch {
      released.push(target.target_id);
    }
  }
  if (released.length) {
    await db.rpc("release_social_target_claims", { p_target_ids: released });
  }
  return { configured: true, queued: targets.length - released.length, outbox };
}

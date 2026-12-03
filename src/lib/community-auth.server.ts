/* eslint-disable @typescript-eslint/no-explicit-any -- Dedicated community authentication tables are service-role only. */
import { isWorkspacePublicBillingAvailable } from "./billing-public.server";
import {
  commerceTokenHash,
  plausibleCommerceToken,
  resolveCommerceGrantByToken,
} from "./commerce-access.server";
import { normalizeEmailRecipient } from "./email-recipient";

export const COMMUNITY_SESSION_COOKIE = "__Host-bento_community";
/** Retain up to eight independently verified communities on one origin. */
export const MAX_COMMUNITY_SESSION_COOKIES = 8;
export const COMMUNITY_SESSION_DAYS = 30;
export const COMMUNITY_EMAIL_CODE_MINUTES = 10;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const requiredGrantFields = [
  "id",
  "product_id",
  "creator_id",
  "buyer_email",
  "status",
  "expires_at",
];

export type CommunityAuthorizationGrant = {
  id: string;
  product_id: string;
  creator_id: string;
  buyer_email: string;
  status: string;
  expires_at: string | null;
};

export function communitySessionCookieName(grantId: string) {
  return `${COMMUNITY_SESSION_COOKIE}_${grantId.replaceAll("-", "").toLowerCase()}`;
}

export function isCommunitySessionCookieName(name: string) {
  return new RegExp(`^${COMMUNITY_SESSION_COOKIE}_[a-f0-9]{32}$`).test(name);
}

/** Explicit null is important: Worker handlers cannot use TanStack's ambient request. */
export function communitySessionTokenFromRequest(request: Request, grantId: string): string | null {
  const cookieName = communitySessionCookieName(grantId);
  const cookies = (request.headers.get("cookie") ?? "").split(";").map((value) => value.trim());
  const matching = cookies.filter((value) => value.startsWith(`${cookieName}=`));
  if (matching.length !== 1) return null;
  const value = matching[0].slice(cookieName.length + 1);
  return plausibleCommerceToken(value) ? value : null;
}

export async function communityGrantIsEligible(db: any, grant: CommunityAuthorizationGrant) {
  if (
    !grant?.id ||
    !grant.product_id ||
    !grant.creator_id ||
    !normalizeEmailRecipient(grant.buyer_email) ||
    grant.status !== "active" ||
    (grant.expires_at !== null &&
      (!Number.isFinite(Date.parse(grant.expires_at)) ||
        Date.parse(grant.expires_at) <= Date.now()))
  )
    return false;
  const { data: product, error } = await db
    .from("commerce_products")
    .select("kind")
    .eq("id", grant.product_id)
    .eq("creator_id", grant.creator_id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (
    !!product &&
    ["paid_community", "membership"].includes(product.kind) &&
    (await isWorkspacePublicBillingAvailable(grant.creator_id))
  );
}

export async function communitySessionMatchesGrant(
  db: any,
  grant: CommunityAuthorizationGrant,
  rawSessionToken?: string | null | Request,
) {
  const token =
    rawSessionToken === undefined
      ? (await import("@tanstack/react-start/server")).getCookie(
          communitySessionCookieName(grant.id),
        )
      : rawSessionToken !== null && typeof rawSessionToken === "object"
        ? communitySessionTokenFromRequest(rawSessionToken, grant.id)
        : rawSessionToken;
  if (!plausibleCommerceToken(token) || !(await communityGrantIsEligible(db, grant))) return false;
  const { data: session, error } = await db
    .from("commerce_community_member_sessions")
    .select("id")
    .eq("token_hash", await commerceTokenHash(token!))
    .eq("grant_id", grant.id)
    .eq("email_normalized", normalizeEmailRecipient(grant.buyer_email))
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) throw new Error(error.message);
  return !!session;
}

export async function resolveVerifiedCommunityGrant(
  db: any,
  token: string,
  select = "*",
  rawSessionToken?: string | null | Request,
) {
  const fields = select.split(",").map((field) => field.trim());
  if (!fields.includes("*")) {
    for (const field of requiredGrantFields) if (!fields.includes(field)) select += `,${field}`;
  }
  const grant = await resolveCommerceGrantByToken(db, token, select);
  return grant && (await communitySessionMatchesGrant(db, grant, rawSessionToken)) ? grant : null;
}

function signingSecret() {
  const secret = process.env.EMAIL_SIGNING_SECRET?.trim();
  if (!secret || encoder.encode(secret).byteLength < 32) {
    throw new Error("Community email verification is temporarily unavailable.");
  }
  return encoder.encode(secret);
}

export function generateCommunityEmailCode() {
  const values = new Uint32Array(1);
  const ceiling = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  do {
    crypto.getRandomValues(values);
  } while (values[0] >= ceiling);
  return String(values[0] % 1_000_000).padStart(6, "0");
}

export async function communityEmailCodeHash(challengeId: string, code: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    signingSecret(),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`community-email-otp:${challengeId}:${code}`),
  );
  return Array.from(new Uint8Array(signature), (value) => value.toString(16).padStart(2, "0")).join(
    "",
  );
}

async function codeEncryptionKey() {
  const bytes = await crypto.subtle.digest("SHA-256", signingSecret());
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function base64(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (value) => String.fromCharCode(value)).join(""));
}

async function encryptValue(binding: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(binding) },
    await codeEncryptionKey(),
    encoder.encode(value),
  );
  return `v1.${base64(iv)}.${base64(new Uint8Array(encrypted))}`;
}

async function decryptValue(binding: string, ciphertext: string) {
  const [version, encodedIv, encodedData, extra] = ciphertext.split(".");
  if (version !== "v1" || !encodedIv || !encodedData || extra || ciphertext.length > 300)
    throw new Error("Invalid verification email.");
  const bytes = (value: string) =>
    Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(encodedIv), additionalData: encoder.encode(binding) },
    await codeEncryptionKey(),
    bytes(encodedData),
  );
  return decoder.decode(plaintext);
}

export async function encryptCommunityEmailCode(challengeId: string, code: string) {
  return encryptValue(`community-email-code:${challengeId}`, code);
}

export async function decryptCommunityEmailCode(challengeId: string, ciphertext: string) {
  const code = await decryptValue(`community-email-code:${challengeId}`, ciphertext);
  if (!/^\d{6}$/.test(code)) throw new Error("Invalid verification email.");
  return code;
}

/** Randomized handles preserve a usable cooldown challenge without revealing its stable UUID. */
export async function sealCommunityChallengeId(challengeId: string) {
  return encryptValue("community-email-challenge-handle", challengeId);
}

export async function openCommunityChallengeId(handle: string): Promise<string | null> {
  try {
    const id = await decryptValue("community-email-challenge-handle", handle);
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

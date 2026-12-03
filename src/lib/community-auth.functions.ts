/* eslint-disable @typescript-eslint/no-explicit-any -- Community verification tables and RPCs are service-role only. */
import { createServerFn } from "@tanstack/react-start";
import { deleteCookie, getCookies, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  commerceTokenHash,
  plausibleCommerceToken,
  randomCommerceToken,
  resolveCommerceGrantByToken,
} from "./commerce-access.server";
import {
  COMMUNITY_EMAIL_CODE_MINUTES,
  COMMUNITY_SESSION_COOKIE,
  COMMUNITY_SESSION_DAYS,
  MAX_COMMUNITY_SESSION_COOKIES,
  communitySessionCookieName,
  isCommunitySessionCookieName,
  communityEmailCodeHash,
  communityGrantIsEligible,
  encryptCommunityEmailCode,
  generateCommunityEmailCode,
  sealCommunityChallengeId,
  openCommunityChallengeId,
} from "./community-auth.server";
import { normalizeEmailRecipient } from "./email-recipient";
import { enqueueEmail } from "./email.server";
import { enforceRequestRateLimit } from "./request-security.server";

const requestSchema = z.object({
  token: z.string().min(1).max(200),
  email: z.string().trim().email().max(254),
});
const fields = "id, product_id, creator_id, buyer_email, status, expires_at";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };

async function matchingGrant(token: string, email: string) {
  const db = supabaseAdmin as any;
  const grant = await resolveCommerceGrantByToken(db, token, fields);
  if (
    !grant ||
    normalizeEmailRecipient(grant.buyer_email) !== email ||
    !(await communityGrantIsEligible(db, grant))
  )
    return null;
  return grant;
}

async function limit(scope: string, email: string) {
  await enforceRequestRateLimit("AUTH_EMAIL_RATE_LIMITER", scope);
  await enforceRequestRateLimit(
    "AUTH_EMAIL_RATE_LIMITER",
    `${scope}-email`,
    await commerceTokenHash(email),
  );
}

export const requestCommunityEmailCode = createServerFn({ method: "POST" })
  .validator((input) => requestSchema.parse(input))
  .handler(async ({ data }) => {
    const email = normalizeEmailRecipient(data.email)!;
    await limit("community-email-code-request", email);
    const challengeId = crypto.randomUUID();
    const generic = { ok: true as const, challengeId: await sealCommunityChallengeId(challengeId) };
    const grant = await matchingGrant(data.token, email);
    if (!grant) return generic;
    const code = generateCommunityEmailCode();
    const payload = {
      challengeId,
      codeCiphertext: await encryptCommunityEmailCode(challengeId, code),
      expiresInMinutes: COMMUNITY_EMAIL_CODE_MINUTES,
    };
    const { data: issued, error } = await (supabaseAdmin as any).rpc(
      "issue_commerce_community_email_code",
      {
        p_grant_id: grant.id,
        p_email: email,
        p_challenge_id: challengeId,
        p_code_hash: await communityEmailCodeHash(challengeId, code),
        p_email_payload: payload,
      },
    );
    if (error) throw new Error(error.message);
    if (!issued?.issued) {
      return {
        ok: true as const,
        challengeId: await sealCommunityChallengeId(
          typeof issued?.challenge_id === "string" ? issued.challenge_id : challengeId,
        ),
      };
    }
    // The RPC already persisted this exact event atomically with the challenge.
    // enqueueEmail's idempotent upsert only kicks the normal budgeted delivery queue.
    try {
      await enqueueEmail({
        eventKey: `community-email-otp:${challengeId}`,
        eventType: "community_email_otp",
        recipientEmail: email,
        payload,
        immediate: true,
      });
    } catch {
      console.error("[community] verification email kick deferred to the outbox scheduler");
    }
    return generic;
  });

export const verifyCommunityEmailCode = createServerFn({ method: "POST" })
  .validator((input) =>
    requestSchema
      .extend({ challengeId: z.string().max(300), code: z.string().regex(/^\d{6}$/) })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const email = normalizeEmailRecipient(data.email)!;
    await limit("community-email-code-verify", email);
    const challengeId = await openCommunityChallengeId(data.challengeId);
    if (!challengeId) return { ok: false };
    const grant = await matchingGrant(data.token, email);
    if (!grant) return { ok: false };
    const sessionToken = randomCommerceToken();
    const { data: consumed, error } = await (supabaseAdmin as any).rpc(
      "consume_commerce_community_email_code",
      {
        p_grant_id: grant.id,
        p_email: email,
        p_challenge_id: challengeId,
        p_code_hash: await communityEmailCodeHash(challengeId, data.code),
        p_session_token_hash: await commerceTokenHash(sessionToken),
        p_session_expires_at: new Date(
          Date.now() + COMMUNITY_SESSION_DAYS * 86_400_000,
        ).toISOString(),
      },
    );
    if (error) throw new Error(error.message);
    if (consumed?.verified !== true) return { ok: false };
    const cookieName = communitySessionCookieName(grant.id);
    // Browser Cookie headers list same-path cookies in creation order. Keep the
    // newest seven other memberships plus this one; eviction only removes the
    // browser cookie, and does not revoke another community/device's session.
    const others = Object.keys(getCookies()).filter(
      (name) => isCommunitySessionCookieName(name) && name !== cookieName,
    );
    for (const name of others.slice(
      0,
      Math.max(0, others.length - (MAX_COMMUNITY_SESSION_COOKIES - 1)),
    )) {
      deleteCookie(name, cookieOptions);
    }
    setCookie(cookieName, sessionToken, {
      ...cookieOptions,
      maxAge: COMMUNITY_SESSION_DAYS * 86400,
    });
    return { ok: true };
  });

export const logoutCommunityMember = createServerFn({ method: "POST" }).handler(async () => {
  const cookies = getCookies();
  const names = Object.keys(cookies)
    .filter(isCommunitySessionCookieName)
    .slice(0, MAX_COMMUNITY_SESSION_COOKIES);
  // Also clear the preceding deployment's single cookie during the transition.
  if (cookies[COMMUNITY_SESSION_COOKIE]) names.push(COMMUNITY_SESSION_COOKIE);
  const hashes = await Promise.all(
    names
      .map((name) => cookies[name])
      .filter(plausibleCommerceToken)
      .map((token) => commerceTokenHash(token!)),
  );
  if (hashes.length) {
    const { error } = await (supabaseAdmin as any)
      .from("commerce_community_member_sessions")
      .update({ revoked_at: new Date().toISOString() })
      .in("token_hash", [...new Set(hashes)]);
    if (error) throw new Error(error.message);
  }
  for (const name of names) deleteCookie(name, cookieOptions);
  return { ok: true };
});

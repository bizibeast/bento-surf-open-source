import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertSocialOAuthRedirectMatchesEnvironment,
  authorizationUrl,
  normalizedSocialConnectionScopes,
  socialProviderCredentialsConfigured,
  socialProviderReadiness,
  socialProviderRedirectUri,
  socialProviderRequestedScopes,
} from "./social-oauth.functions";

const ENV_KEYS = [
  "VITE_APP_URL",
  "META_INSTAGRAM_APP_ID",
  "META_INSTAGRAM_APP_SECRET",
  "META_FACEBOOK_APP_ID",
  "META_FACEBOOK_APP_SECRET",
  "REDDIT_CLIENT_ID",
  "REDDIT_CLIENT_SECRET",
  "LINKEDIN_CLIENT_ID",
  "LINKEDIN_COMMENT_ACCESS_APPROVED",
  "LINKEDIN_ANALYTICS_ACCESS_APPROVED",
  "META_INSTAGRAM_BUSINESS_DISCOVERY_APPROVED",
  "LINKEDIN_CLIENT_SECRET",
  "SOCIAL_CONNECTION_ENCRYPTION_KEY",
  "THREADS_PROFILE_DISCOVERY_APPROVED",
] as const;

const originalEnvironment = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function setEnvironment(name: (typeof ENV_KEYS)[number], value: string) {
  process.env[name] = value;
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    const originalValue = originalEnvironment[key];
    if (originalValue === undefined) delete process.env[key];
    else process.env[key] = originalValue;
  }
});

describe("social provider credential readiness", () => {
  it("queues the initial Insights import after generic and Instagram connections persist", () => {
    expect(
      readFileSync(join(process.cwd(), "src/lib/social-oauth.functions.ts"), "utf8"),
    ).toContain("queueInitialSocialInsightsImport");
    expect(
      readFileSync(join(process.cwd(), "src/lib/social-connections.functions.ts"), "utf8"),
    ).toContain("queueInitialSocialInsightsImport");
  });
  it("reuses the published Meta app for Facebook Pages", () => {
    setEnvironment("META_INSTAGRAM_APP_ID", "meta-app");
    setEnvironment("META_INSTAGRAM_APP_SECRET", "meta-secret");

    expect(socialProviderCredentialsConfigured("facebook")).toBe(true);
  });

  it("prefers but does not require dedicated Facebook credentials", () => {
    setEnvironment("META_FACEBOOK_APP_ID", "facebook-app");
    setEnvironment("META_FACEBOOK_APP_SECRET", "facebook-secret");

    expect(socialProviderCredentialsConfigured("facebook")).toBe(true);
  });

  it("reuses the published Meta app for Threads", () => {
    setEnvironment("META_INSTAGRAM_APP_ID", "meta-app");
    setEnvironment("META_INSTAGRAM_APP_SECRET", "meta-secret");

    expect(socialProviderCredentialsConfigured("threads")).toBe(true);
  });

  it("never combines credentials from two different Meta app pairs", () => {
    setEnvironment("META_FACEBOOK_APP_ID", "partial-facebook-app");
    setEnvironment("META_INSTAGRAM_APP_SECRET", "partial-instagram-secret");

    expect(socialProviderCredentialsConfigured("facebook")).toBe(false);
  });

  it("reports Reddit readiness when its official API credentials are configured", () => {
    setEnvironment("REDDIT_CLIENT_ID", "reddit-client");
    setEnvironment("REDDIT_CLIENT_SECRET", "reddit-secret");
    setEnvironment("SOCIAL_CONNECTION_ENCRYPTION_KEY", "a".repeat(64));

    expect(socialProviderReadiness().reddit).toBe(true);
  });

  it("keeps a provider locked if either credential is missing", () => {
    setEnvironment("LINKEDIN_CLIENT_ID", "linkedin-client");

    expect(socialProviderCredentialsConfigured("linkedin")).toBe(false);
  });

  it("preserves requested permissions when a token response omits scope", () => {
    expect(normalizedSocialConnectionScopes("threads", undefined)).toEqual([
      "threads_basic",
      "threads_content_publish",
      "threads_manage_insights",
    ]);
    expect(normalizedSocialConnectionScopes("linkedin", "openid w_member_social")).toEqual([
      "openid",
      "w_member_social",
    ]);
    expect(socialProviderRequestedScopes("reddit")).toContain("submit");
  });

  it("requests Threads profile discovery only after its permission is approved", () => {
    delete process.env.THREADS_PROFILE_DISCOVERY_APPROVED;
    expect(socialProviderRequestedScopes("threads")).not.toContain("threads_profile_discovery");
    setEnvironment("THREADS_PROFILE_DISCOVERY_APPROVED", "true");
    expect(socialProviderRequestedScopes("threads")).toContain("threads_profile_discovery");
  });

  it("requests LinkedIn comment access only when approved", () => {
    delete process.env.LINKEDIN_COMMENT_ACCESS_APPROVED;
    expect(socialProviderRequestedScopes("linkedin")).not.toContain("w_member_social_feed");
    setEnvironment("LINKEDIN_COMMENT_ACCESS_APPROVED", "true");
    expect(socialProviderRequestedScopes("linkedin")).toContain("w_member_social_feed");
  });

  it("requests only LinkedIn sign-in and publishing scopes", () => {
    expect(socialProviderRequestedScopes("linkedin")).toEqual([
      "openid",
      "profile",
      "w_member_social",
    ]);
  });

  it("adds analytics and Business Discovery scopes only after explicit app approval", () => {
    delete process.env.LINKEDIN_ANALYTICS_ACCESS_APPROVED;
    delete process.env.META_INSTAGRAM_BUSINESS_DISCOVERY_APPROVED;
    expect(socialProviderRequestedScopes("linkedin")).not.toContain("r_member_postAnalytics");
    expect(socialProviderRequestedScopes("facebook")).not.toContain("instagram_basic");
    setEnvironment("LINKEDIN_ANALYTICS_ACCESS_APPROVED", "true");
    setEnvironment("META_INSTAGRAM_BUSINESS_DISCOVERY_APPROVED", "true");
    expect(socialProviderRequestedScopes("linkedin")).toEqual(
      expect.arrayContaining(["r_member_social", "r_member_postAnalytics"]),
    );
    expect(socialProviderRequestedScopes("facebook")).toContain("instagram_basic");
  });

  it("requests YouTube channel analytics access", () => {
    expect(socialProviderRequestedScopes("youtube")).toContain(
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    );
  });

  it("requests only the TikTok scopes used by Direct Post and Social Insights", () => {
    expect(socialProviderRequestedScopes("tiktok")).toEqual([
      "user.info.basic",
      "user.info.stats",
      "video.list",
      "video.publish",
    ]);
  });

  it("requests Instagram audio permissions only for the dedicated Facebook grant", () => {
    const regular = new URL(authorizationUrl("facebook", "app", "state", "challenge"));
    const audio = new URL(authorizationUrl("facebook", "app", "state", "challenge", true));
    expect(regular.searchParams.get("scope")).not.toContain("instagram_content_publish");
    expect(audio.searchParams.get("scope")?.split(",")).toEqual([
      "pages_show_list",
      "pages_read_engagement",
      "instagram_basic",
      "instagram_content_publish",
    ]);
    expect(audio.searchParams.get("auth_type")).toBe("rerequest");
  });

  it("requests Facebook Page publishing and Messenger scopes together", () => {
    expect(socialProviderRequestedScopes("facebook")).toEqual([
      "pages_show_list",
      "pages_read_user_content",
      "pages_read_engagement",
      "pages_manage_posts",
      "pages_manage_metadata",
      "pages_manage_engagement",
      "pages_messaging",
      "read_insights",
    ]);
  });

  it("requests X posting and Direct Message scopes together", () => {
    expect(socialProviderRequestedScopes("twitter")).toEqual([
      "tweet.read",
      "tweet.write",
      "users.read",
      "offline.access",
      "media.write",
      "like.read",
      "dm.read",
      "dm.write",
    ]);
  });

  it("builds the exact production LinkedIn callback URL", () => {
    setEnvironment("VITE_APP_URL", "https://app.example.com/");

    expect(socialProviderRedirectUri("linkedin")).toBe(
      "https://app.example.com/integrations/social/linkedin/callback",
    );
  });

  it("builds the exact staging LinkedIn callback URL", () => {
    setEnvironment("VITE_APP_URL", "https://app.test.example.com");

    expect(socialProviderRedirectUri("linkedin")).toBe(
      "https://app.test.example.com/integrations/social/linkedin/callback",
    );
  });

  it("rejects an OAuth callback started in a different Bento environment", () => {
    setEnvironment("VITE_APP_URL", "https://app.test.example.com");

    expect(() =>
      assertSocialOAuthRedirectMatchesEnvironment(
        "linkedin",
        "https://app.example.com/integrations/social/linkedin/callback",
      ),
    ).toThrow("different Bento environment");
  });
});

it.each([
  ["facebook", "instagram_basic"],
  ["threads", "threads_keyword_search"],
] as const)("adds %s discovery only on explicit authorization", (provider, scope) => {
  const scopes = (discover: boolean) =>
    new URL(authorizationUrl(provider, "app", "state", "challenge", false, discover)).searchParams
      .get("scope")
      ?.split(",");
  expect(scopes(false)).not.toContain(scope);
  expect(scopes(true)).toContain(scope);
});
it("requests profile discovery once even when already enabled", () => {
  setEnvironment("THREADS_PROFILE_DISCOVERY_APPROVED", "true");
  const url = new URL(authorizationUrl("threads", "app", "state", "challenge", false, true));
  expect(
    url.searchParams
      .get("scope")
      ?.split(",")
      .filter((x) => x === "threads_profile_discovery"),
  ).toHaveLength(1);
});
it("keeps deletion and moderation out of ordinary connections and read-only discovery", () => {
  for (const [provider, permissions] of [
    ["facebook", ["instagram_manage_contents"]],
    ["threads", ["threads_manage_replies", "threads_read_replies", "threads_delete"]],
  ] as const) {
    const scopes = (discovery: boolean, manage: boolean) =>
      new URL(
        authorizationUrl(provider, "app", "state", "challenge", false, discovery, manage),
      ).searchParams
        .get("scope")
        ?.split(",");
    for (const scope of permissions) {
      expect(scopes(false, false)).not.toContain(scope);
      expect(scopes(true, false)).not.toContain(scope);
      expect(scopes(true, true)).toContain(scope);
    }
  }
});

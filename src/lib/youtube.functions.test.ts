import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  connection: null as Record<string, unknown> | null,
  eq: vi.fn(),
  token: vi.fn(async () => "test-token"),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = { middleware: () => builder, validator: () => builder, handler: () => vi.fn() };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const query = {
        select: () => query,
        eq: (...args: unknown[]) => {
          mocks.eq(...args);
          return query;
        },
        maybeSingle: async () => ({ data: mocks.connection, error: null }),
      };
      return query;
    },
  },
}));
vi.mock("./social-publisher.server", () => ({ accessTokenForConnection: mocks.token }));
vi.mock("./plan.server", () => ({ requirePlanEntitlement: vi.fn() }));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
import { saveYouTubeKeywordsForUser, youtubeOptionsForUser } from "./youtube.functions";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mocks.connection = null;
});

describe("owned YouTube settings", () => {
  it("refuses unowned or inactive connections before reading tokens or calling YouTube", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      youtubeOptionsForUser("owner", { connectionId: "other-connection" }),
    ).rejects.toThrow(/Reconnect/);
    expect(mocks.eq).toHaveBeenCalledWith("user_id", "owner");
    expect(mocks.eq).toHaveBeenCalledWith("provider", "youtube");
    expect(mocks.eq).toHaveBeenCalledWith("status", "active");
    expect(mocks.token).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("requires management consent before changing channel-wide keywords", async () => {
    mocks.connection = {
      id: "connection",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
    };
    await expect(
      saveYouTubeKeywordsForUser("owner", { connectionId: "connection", keywords: "creator" }),
    ).rejects.toThrow(/Reconnect/);
    expect(mocks.token).not.toHaveBeenCalled();
  });

  it("preserves unrelated branding settings and updates only the verified channel", async () => {
    mocks.connection = {
      id: "connection",
      provider_user_id: "owned-channel",
      scopes: ["https://www.googleapis.com/auth/youtube.force-ssl"],
    };
    let payload: Record<string, unknown> | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "PUT") {
          payload = JSON.parse(String(init.body));
          return Response.json({ id: "owned-channel" });
        }
        return Response.json({
          items: [
            {
              id: "owned-channel",
              brandingSettings: {
                channel: {
                  title: "Original title",
                  description: "Original bio",
                  country: "IN",
                  keywords: "old",
                },
                image: { bannerExternalUrl: "https://example.com/banner.jpg" },
              },
            },
          ],
        });
      }),
    );
    await expect(
      saveYouTubeKeywordsForUser("owner", {
        connectionId: "connection",
        keywords: 'creator "video tips"',
      }),
    ).resolves.toEqual({ saved: true });
    expect(payload).toMatchObject({
      id: "owned-channel",
      brandingSettings: {
        channel: {
          title: "Original title",
          description: "Original bio",
          country: "IN",
          keywords: 'creator "video tips"',
        },
        image: { bannerExternalUrl: "https://example.com/banner.jpg" },
      },
    });
  });
});

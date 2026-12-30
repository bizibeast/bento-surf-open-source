import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  clicks: [] as Array<{ id: string; link_id: string }>,
  destination: "https://example.com/guide?signature=keep-me#chapter-1" as string | null,
  clickError: false,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: state.rpc,
    from: (table: string) => {
      if (table === "instagram_dm_link_clicks")
        return {
          insert: async (row: { id: string; link_id: string }) => {
            state.clicks.push(row);
            return { error: state.clickError ? new Error("Unavailable") : null };
          },
        };
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({
          data: state.destination ? { destination_url: state.destination } : null,
          error: null,
        }),
      };
      for (const method of ["select", "eq", "gt"]) chain[method] = () => chain;
      return chain;
    },
  },
}));
import {
  createAutoDmDeliveryLink,
  handleAutoDmLinkRequest,
  validAutoDmDestination,
} from "./auto-dm-links.server";

const automationId = "11111111-1111-4111-8111-111111111111";
const deliveryId = "22222222-2222-4222-8222-222222222222";
const eventId = "33333333-3333-4333-8333-333333333333";
const destination = "https://example.com/guide?signature=keep-me#chapter-1";
const makeLink = () => createAutoDmDeliveryLink({ eventId, automationId, destination });

async function makeLegacyLink() {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode("a".repeat(64)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(
        `bento-auto-dm-link-v1\nhttps://bento.example\n${automationId}\n${deliveryId}`,
      ),
    ),
  );
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `https://bento.example/r?act=${automationId}&d=${deliveryId}&h=${hex}`;
}

beforeEach(() => {
  state.rpc.mockReset().mockResolvedValue({ data: deliveryId, error: null });
  state.clicks = [];
  state.destination = destination;
  state.clickError = false;
  vi.stubEnv("VITE_PUBLIC_URL", "https://bento.example");
  vi.stubEnv("SOCIAL_CONNECTION_ENCRYPTION_KEY", "a".repeat(64));
});
afterEach(() => vi.unstubAllEnvs());

describe("Instagram delivery links", () => {
  it("exposes only a delivery-specific token and preserves retries and destination URLs", async () => {
    const link = await makeLink();
    expect(await makeLink()).toBe(link);
    expect(new URL(link).origin).toBe("https://bento.example");
    expect([...new URL(link).searchParams.keys()]).toEqual(["token"]);
    expect(link).not.toContain(automationId);
    const responses = await Promise.all(
      [1, 2, 3].map(() => handleAutoDmLinkRequest(new Request(link))),
    );
    for (const response of responses) {
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(destination);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    }
    expect(new Set(state.clicks.map((row) => row.id)).size).toBe(3);
    expect(state.clicks.every((row) => row.link_id === deliveryId)).toBe(true);
    state.rpc.mockResolvedValue({ data: crypto.randomUUID(), error: null });
    const nextLink = await createAutoDmDeliveryLink({
      eventId: crypto.randomUUID(),
      automationId,
      destination,
    });
    expect(new URL(nextLink).searchParams.get("token")).not.toBe(
      new URL(link).searchParams.get("token"),
    );
    expect(nextLink).not.toContain(automationId);
    expect((await handleAutoDmLinkRequest(new Request(nextLink))).headers.get("location")).toBe(
      destination,
    );
  });

  it("rejects altered tokens, delivery swaps, duplicate tokens and mixed formats", async () => {
    const link = await makeLink();
    const invalid = new URL(link);
    const token = invalid.searchParams.get("token")!;
    invalid.searchParams.set("token", `${deliveryId}.${"0".repeat(64)}`);
    expect((await handleAutoDmLinkRequest(new Request(invalid))).status).toBe(404);
    invalid.searchParams.set("token", `${crypto.randomUUID()}.${token.split(".")[1]}`);
    expect((await handleAutoDmLinkRequest(new Request(invalid))).status).toBe(404);
    for (const suffix of [`&token=${token}`, `&act=${automationId}`, `&d=${deliveryId}`, "&h=x"])
      expect((await handleAutoDmLinkRequest(new Request(`${link}${suffix}`))).status).toBe(404);
    invalid.searchParams.set("token", `${token}.extra`);
    expect((await handleAutoDmLinkRequest(new Request(invalid))).status).toBe(404);
    expect(state.clicks).toHaveLength(0);
  });

  it("continues opening previously sent links and rejects changed legacy parameters", async () => {
    const link = await makeLegacyLink();
    const response = await handleAutoDmLinkRequest(new Request(link));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(destination);
    expect(state.clicks).toHaveLength(1);
    const invalid = new URL(link);
    invalid.searchParams.set("act", crypto.randomUUID());
    expect((await handleAutoDmLinkRequest(new Request(invalid))).status).toBe(404);
    expect((await handleAutoDmLinkRequest(new Request(`${link}&d=${deliveryId}`))).status).toBe(
      404,
    );
    expect(state.clicks).toHaveLength(1);
  });

  it("accepts Meta click-tracking parameters without changing the stored destination", async () => {
    for (const link of [await makeLink(), await makeLegacyLink()]) {
      expect(
        (await handleAutoDmLinkRequest(new Request(`${link}&fbclid=meta-click-id`))).headers.get(
          "location",
        ),
      ).toBe(destination);
    }
  });
  it("does not count HEAD requests and rejects expired/deleted links", async () => {
    const link = await makeLink();
    expect((await handleAutoDmLinkRequest(new Request(link, { method: "HEAD" }))).status).toBe(302);
    expect(state.clicks).toHaveLength(0);
    state.destination = null;
    expect((await handleAutoDmLinkRequest(new Request(link))).status).toBe(410);
  });

  it("preserves resource access if analytics is unavailable", async () => {
    const link = await makeLink();
    state.clickError = true;
    expect((await handleAutoDmLinkRequest(new Request(link))).headers.get("location")).toBe(
      destination,
    );
  });

  it("isolates instance origins and signing context", async () => {
    const original = await makeLink();
    vi.stubEnv("VITE_PUBLIC_URL", "https://other.example");
    const moved = await makeLink();
    expect(new URL(moved).origin).toBe("https://other.example");
    expect((await handleAutoDmLinkRequest(new Request(original))).status).toBe(404);
    expect(
      (
        await handleAutoDmLinkRequest(
          new Request(original.replace("bento.example", "other.example")),
        )
      ).status,
    ).toBe(404);
  });

  it.each([
    "http://example.com",
    "https://user:pass@example.com",
    "https://127.0.0.1/x",
    "https://[::1]/",
    "https://bento.example/r?d=x",
    "javascript:alert(1)",
  ])("rejects unsupported destinations: %s", (url) => {
    expect(validAutoDmDestination(url)).toBe(false);
  });
});

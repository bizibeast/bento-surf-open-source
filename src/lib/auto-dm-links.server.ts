/* eslint-disable @typescript-eslint/no-explicit-any -- New service-role RPCs. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = {
  "cache-control": "private, no-store, max-age=0",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};

export function autoDmLinkOrigin() {
  // Self-hosted instances have no separate redirect host, so guide links use the configured public origin.
  for (const value of [process.env.VITE_PUBLIC_URL, process.env.VITE_APP_URL]) {
    try {
      if (value?.trim()) return new URL(value.trim()).origin;
    } catch {
      // Ignore an invalid configured URL and fall back to the local default.
    }
  }
  return "http://localhost:8080";
}

export function validAutoDmDestination(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      value.length <= 2048 &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      host.includes(".") &&
      !host.endsWith(".local") &&
      !host.endsWith(".localhost") &&
      !/^[\d.]+$/.test(host) &&
      !host.startsWith("[") &&
      host !== new URL(autoDmLinkOrigin()).hostname.toLowerCase()
    );
  } catch {
    return false;
  }
}

async function signingKey() {
  const secret = process.env.SOCIAL_CONNECTION_ENCRYPTION_KEY?.trim();
  if (!secret) throw new Error("Auto-DM link signing is not configured.");
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function signingData(automationId: string | null, deliveryId: string) {
  return encoder.encode(
    automationId === null
      ? `bento-auto-dm-link-v2\n${autoDmLinkOrigin()}\n${deliveryId}`
      : `bento-auto-dm-link-v1\n${autoDmLinkOrigin()}\n${automationId}\n${deliveryId}`,
  );
}

export async function createAutoDmDeliveryLink(input: {
  eventId: string;
  automationId: string;
  destination: string;
}) {
  if (!validAutoDmDestination(input.destination))
    throw new Error("The guide needs a public HTTPS destination.");
  const { data, error } = await (supabaseAdmin as any).rpc("register_instagram_dm_link", {
    p_event_id: input.eventId,
    p_automation_id: input.automationId,
    p_destination_url: input.destination,
  });
  if (error || typeof data !== "string" || !uuid.test(data))
    throw new Error("Unable to create the guide link.");
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await signingKey(), signingData(null, data)),
  );
  const url = new URL("/r", autoDmLinkOrigin());
  const signatureHex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  // Only a delivery-specific opaque token is public; campaign and recipient IDs stay private.
  url.searchParams.set("token", `${data}.${signatureHex}`);
  return url.toString();
}

/** The destination never comes from the public request. Every GET records a new visit. */
export async function handleAutoDmLinkRequest(request: Request) {
  const url = new URL(request.url);
  if (url.origin !== autoDmLinkOrigin()) return new Response("Not found", { status: 404, headers });
  if (url.pathname === "/robots.txt")
    return new Response("User-agent: *\nDisallow: /\n", { headers });
  if (url.pathname !== "/r") return new Response("Not found", { status: 404, headers });
  if (!["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 405, headers: { ...headers, allow: "GET, HEAD" } });
  const opaque = url.searchParams.has("token");
  const parts = (url.searchParams.get("token") || "").split(".");
  const act = opaque ? null : url.searchParams.get("act") || "";
  const delivery = opaque ? parts[0] : url.searchParams.get("d") || "";
  const signature = opaque ? parts[1] || "" : url.searchParams.get("h") || "";
  if (
    (act !== null && !uuid.test(act)) ||
    !uuid.test(delivery) ||
    !/^[0-9a-f]{64}$/.test(signature) ||
    (opaque
      ? parts.length !== 2 ||
        url.searchParams.getAll("token").length !== 1 ||
        ["act", "d", "h"].some((key) => url.searchParams.has(key))
      : ["act", "d", "h"].some((key) => url.searchParams.getAll(key).length !== 1))
  ) {
    return new Response("Invalid link", { status: 404, headers });
  }
  try {
    const bytes = Uint8Array.from(signature.match(/../g)!, (byte) => parseInt(byte, 16));
    if (
      !(await crypto.subtle.verify("HMAC", await signingKey(), bytes, signingData(act, delivery)))
    ) {
      return new Response("Invalid link", { status: 404, headers });
    }
    let query = (supabaseAdmin as any)
      .from("instagram_dm_links")
      .select("destination_url")
      .eq("id", delivery)
      .gt("expires_at", new Date().toISOString());
    // Preserve the original signed links in already-sent Instagram messages.
    if (act !== null) query = query.eq("automation_id", act);
    const { data, error } = await query.maybeSingle();
    if (error) return new Response("Please try again shortly", { status: 503, headers });
    if (!data || !validAutoDmDestination(data.destination_url))
      return new Response("This link has expired or been removed", { status: 410, headers });
    const responseHeaders: Record<string, string> = { ...headers, location: data.destination_url };
    if (request.method === "GET") {
      const clickId = crypto.randomUUID();
      responseHeaders["x-bento-click-id"] = clickId;
      // Analytics must not prevent access to a requested resource.
      try {
        const { error: clickError } = await (supabaseAdmin as any)
          .from("instagram_dm_link_clicks")
          .insert({ id: clickId, link_id: delivery });
        if (clickError) console.warn("[instagram-auto-dm] click recording unavailable");
      } catch {
        console.warn("[instagram-auto-dm] click recording unavailable");
      }
    }
    return new Response(null, { status: 302, headers: responseHeaders });
  } catch {
    return new Response("Please try again shortly", { status: 503, headers });
  }
}

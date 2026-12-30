import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptServerSecret } from "./secret-crypto.server";
import { connectedMetaPosts } from "./content-discover-free-search.server";
import { canUseMetaDiscover } from "./meta-discover-access.server";

// Use a single supported tag derived from a topic the owner explicitly chose.
// Never submit free-form Brain content or spend a new tag on arbitrary prose.
export function discoverTag(topics: string[]) {
  for (const topic of topics) {
    const key = topic
      .toLowerCase()
      .trim()
      .replace(/^#/, "")
      .replace(/[ _-]+/g, "");
    if (
      [
        "ai",
        "aitools",
        "aibuilding",
        "buildingwithai",
        "artificialintelligence",
        "aiagents",
        "aiautomation",
      ].includes(key)
    )
      return "aitools";
    if (
      [
        "software",
        "design",
        "marketing",
        "startups",
        "startupjourney",
        "fitness",
        "food",
        "travel",
        "beauty",
        "fashion",
      ].includes(key)
    )
      return key;
  }
  return null;
}
export async function personalDiscoverPosts(actor: string, owner: string, topics: string[]) {
  const tag = discoverTag(topics);
  if (!tag || !canUseMetaDiscover(actor, owner)) return [];
  const { data, error } = await supabaseAdmin
    .from("social_connections")
    .select("provider_user_id,facebook_user_access_token,scopes")
    .eq("user_id", owner)
    .eq("provider", "facebook")
    .eq("status", "active")
    .eq("reauth_required", false)
    .contains("scopes", ["instagram_basic", "pages_read_engagement"])
    .limit(2);
  if (error) throw new Error("Instagram account lookup failed.");
  // Multiple Pages need an explicit choice in the manual search form.
  if (data.length !== 1 || !data[0].facebook_user_access_token) return [];
  const token = await decryptServerSecret(data[0].facebook_user_access_token, "social");
  return connectedMetaPosts("Instagram", data[0].provider_user_id, token, tag);
}

// Standard access permits only selected public profiles. Verify each returned
// handle, never substitute the owner's own keyword results as public trends.
export async function competitorPosts(actor: string, owner: string, profiles: string[]) {
  if (!profiles.length || !canUseMetaDiscover(actor, owner)) return [];
  const { data, error } = await supabaseAdmin
    .from("social_connections")
    .select("provider_user_id,provider_handle,access_token")
    .eq("user_id", owner)
    .eq("provider", "threads")
    .eq("status", "active")
    .eq("reauth_required", false)
    .limit(2);
  if (error || data.length !== 1 || !data[0].access_token) return [];
  const token = await decryptServerSecret(data[0].access_token, "social");
  const reads = await Promise.allSettled(
    profiles
      .filter(
        (h) =>
          ["meta", "instagram", "threads", "facebook"].includes(h) && h !== data[0].provider_handle,
      )
      .slice(0, 4)
      .map(async (handle) => {
        const items = await connectedMetaPosts(
          "Threads",
          data[0].provider_user_id,
          token,
          "@" + handle,
        );
        return items
          .filter((item) =>
            new URL(item.canonicalUrl).pathname.toLowerCase().startsWith("/@" + handle + "/post/"),
          )
          .map((item) => ({
            ...item,
            threadsProfile: handle,
            author: "@" + handle,
            authorUrl: "https://www.threads.com/@" + handle,
          }));
      }),
  );
  return reads.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

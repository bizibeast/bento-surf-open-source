import { z } from "zod";
import { readResponseText } from "./request-security.server";

// Short-lived Threads exchanges can omit scope. Never infer optional grants
// from the consent request or send the app secret to a browser.
export async function grantedDiscoveryScopes(
  provider: "facebook" | "threads",
  token: string,
  app: { clientId: string; clientSecret: string },
  account: string,
  fetcher: typeof fetch = fetch,
) {
  const threads = provider === "threads";
  const url = new URL(
    threads
      ? "https://graph.threads.com/v1.0/debug_token"
      : "https://graph.facebook.com/v25.0/me/permissions",
  );
  if (threads) url.searchParams.set("input_token", token);
  const bearer = threads ? "TH|" + app.clientId + "|" + app.clientSecret : token;
  try {
    const response = await fetcher(url.toString(), {
      headers: { Authorization: "Bearer " + bearer },
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const payload: unknown = JSON.parse(await readResponseText(response, 65536));
    if (threads) {
      const { data } = z
        .object({
          data: z.object({
            is_valid: z.literal(true),
            user_id: z.string(),
            scopes: z.array(z.string()),
          }),
        })
        .parse(payload);
      if (data.user_id !== account) return null;
      return [...new Set(data.scopes.filter((s) => /^threads_[a-z_]+$/.test(s)))];
    }
    const result = z
      .object({ data: z.array(z.object({ permission: z.string(), status: z.string() })) })
      .parse(payload);
    return [...new Set(result.data.filter((p) => p.status === "granted").map((p) => p.permission))];
  } catch {
    // Don't include provider bodies, query strings or fetch exceptions in logs.
    return null;
  }
}

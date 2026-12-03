import { describe, expect, it, vi } from "vitest";

import {
  isPublicPageRequest,
  PUBLIC_BLOG_CACHE_CONTROL,
  publicBlogFailureFallback,
  readPublicPageCache,
  storePublicPageCache,
} from "./public-page-cache.server";

function documentRequest(url: string, init?: RequestInit) {
  return new Request(url, {
    headers: { accept: "text/html", ...init?.headers },
    ...init,
  });
}

describe("public page cache boundary", () => {
  it("serves creator HTML with browser revalidation while keeping a short edge cache", async () => {
    const put = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("caches", { default: { put } });
    const response = await storePublicPageCache(
      documentRequest("http://localhost:8080/@bizibeast/store"),
      new Response("<html>Store</html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
      undefined,
    );
    expect(put.mock.calls[0][0].url).toContain("__bento_public_page_cache=creator-v4");
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    const [key, cachedResponse] = put.mock.calls[0];
    expect(cachedResponse.headers.get("cache-control")).toBe("public, max-age=30");
    const match = vi.fn().mockResolvedValue(cachedResponse);
    vi.stubGlobal("caches", { default: { match } });
    const hit = await readPublicPageCache(
      documentRequest("http://localhost:8080/@bizibeast/store"),
    );
    expect(hit?.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect(hit?.headers.get("x-bento-cache")).toBe("HIT");
    expect(match.mock.calls[0][0].url).toBe(key.url);
    vi.unstubAllGlobals();
  });

  it("caches public Bento and product pages", () => {
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/"))).toBe(true);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/@bizibeast"))).toBe(true);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/@bizibeast/links"))).toBe(
      true,
    );
    expect(
      isPublicPageRequest(
        documentRequest("http://localhost:8080/@bizibeast/products/creator-course"),
      ),
    ).toBe(true);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/p/creator-course"))).toBe(
      true,
    );
    expect(isPublicPageRequest(documentRequest("https://creator.example/"))).toBe(true);
    expect(isPublicPageRequest(documentRequest("https://creator.example/about"))).toBe(true);
  });

  it("never caches authenticated, mutation, or application routes", () => {
    for (const path of [
      "/home",
      "/link",
      "/store",
      "/calendar",
      "/community",
      "/content",
      "/content?tab=agent",
      "/post-scheduler",
      "/social-insights",
      "/auto-dms",
      "/mcp",
      "/earn",
      "/settings",
    ]) {
      expect(isPublicPageRequest(documentRequest(`http://localhost:8080${path}`))).toBe(false);
    }
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/api/health"))).toBe(false);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/login"))).toBe(false);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/reset-password"))).toBe(
      false,
    );
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/review/private-token"))).toBe(
      false,
    );
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/library/"))).toBe(false);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/payments/razorpay/id"))).toBe(
      false,
    );
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/calendar"))).toBe(false);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/community"))).toBe(false);
    expect(isPublicPageRequest(documentRequest("http://localhost:8080/link"))).toBe(false);
    expect(
      isPublicPageRequest(
        documentRequest("http://localhost:8080/@bizibeast", {
          headers: { accept: "text/html", cookie: "session=private" },
        }),
      ),
    ).toBe(false);
    expect(
      isPublicPageRequest(documentRequest("http://localhost:8080/@bizibeast", { method: "POST" })),
    ).toBe(false);
  });

  it("keeps screenshot previews out of the visitor HTML cache", () => {
    expect(
      isPublicPageRequest(documentRequest("https://bento.surf/@bizibeast?__bento_preview=1")),
    ).toBe(false);
  });

  it("keeps the last good blog HTML when the origin fails", async () => {
    const stored = new Map<string, Response>();
    vi.stubGlobal("caches", {
      default: {
        put: async (request: Request, response: Response) => {
          stored.set(request.url, response);
        },
        match: async (request: Request) => stored.get(request.url) ?? null,
      },
    });
    const request = documentRequest("http://localhost:8080/blog/creator-website-checklist");
    const fresh = await storePublicPageCache(
      request,
      new Response("<html>Article</html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
      undefined,
    );

    expect(fresh.headers.get("cache-control")).toBe(PUBLIC_BLOG_CACHE_CONTROL);
    expect([...stored.keys()].some((url) => url.includes("v2-last-good"))).toBe(true);
    const fallback = await publicBlogFailureFallback(
      request,
      new Response("unavailable", { status: 500 }),
    );
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get("x-bento-cache")).toBe("STALE");
    expect(fallback.headers.get("x-bento-content")).toBe("last-good");
    expect(await fallback.text()).toContain("Article");
    vi.unstubAllGlobals();
  });
});

it.each(["http://localhost:8080/p/community", "http://localhost:8080/@creator/products/community"])(
  "isolates old product DTO HTML at %s without expiring blog fallback",
  async (url) => {
    const put = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("caches", { default: { put } });
    await storePublicPageCache(
      documentRequest(url),
      new Response("<html>Offer</html>", { headers: { "content-type": "text/html" } }),
      undefined,
    );
    expect(put.mock.calls[0][0].url).toContain("__bento_public_page_cache=commerce-v3");
    vi.unstubAllGlobals();
  },
);

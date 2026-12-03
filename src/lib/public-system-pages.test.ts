import { beforeEach, afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  queries: [] as string[],
  host: "localhost",
  effectivePlan: "creator",
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    let validate = (data: any) => data;
    const builder: any = {
      middleware: () => builder,
      validator: (fn: any) => {
        validate = fn;
        return builder;
      },
      handler: (fn: any) => (input: any) => fn({ data: validate(input?.data) }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHost: () => state.host }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
vi.mock("./plan.server", () => ({
  isSelfHostedEdition: () => true,
  getPlan: async () => state.effectivePlan,
  requirePlanEntitlement: vi.fn(),
}));
vi.mock("./username-alias.server", () => ({
  resolvePublicUsername: async () => ({ userId: "owner", username: "creator" }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      state.queries.push(table);
      let rows = [...(state.tables[table] ?? [])];
      let columns = "*";
      let single = false;
      const query: any = {
        select: (value: string) => {
          columns = value;
          return query;
        },
        eq: (key: string, value: unknown) => {
          rows = rows.filter((row) => row[key] === value);
          return query;
        },
        is: (key: string, value: unknown) => {
          rows = rows.filter((row) => row[key] === value);
          return query;
        },
        in: (key: string, values: unknown[]) => {
          rows = rows.filter((row) => values.includes(row[key]));
          return query;
        },
        not: (key: string) => {
          rows = rows.filter((row) => row[key] != null);
          return query;
        },
        order: () => query,
        limit: (limit: number) => {
          rows = rows.slice(0, limit);
          return query;
        },
        single: () => {
          single = true;
          return query;
        },
        maybeSingle: () => {
          single = true;
          return query;
        },
        then: (resolve: any, reject: any) => {
          const selected = rows.map((row) =>
            columns === "*"
              ? row
              : Object.fromEntries(columns.split(",").map((key) => [key.trim(), row[key.trim()]])),
          );
          return Promise.resolve({
            data: single ? (selected[0] ?? null) : selected,
            error: null,
          }).then(resolve, reject);
        },
      };
      return query;
    },
  },
}));

import { loadPublicProfileByUsername } from "./profile.functions";
import { getPublicBookingCalendar } from "./booking.functions";
import { getPublicCommerceProduct, getPublicCommerceStore } from "./commerce.functions";
import { getPublicNewsletterPublications } from "./newsletter.functions";

const pageId = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  state.host = "localhost";
  state.effectivePlan = "creator";
  state.queries = [];
  state.tables = {
    profiles: [
      {
        id: "owner",
        username: "creator",
        display_name: "Creator",
        bio: "Creator bio",
        plan_id: "creator",
        is_pro: true,
        calendar_page_enabled: true,
        store_page_enabled: true,
        social_insights_enabled: false,
      },
    ],
    pages: ["calendar", "store", "newsletter"].map((system, position) => ({
      id: `${pageId.slice(0, -1)}${position + 1}`,
      system,
      name: system,
      slug: `__system_${system}`,
      user_id: "owner",
      url: null,
      is_visible: true,
      position,
    })),
    blocks: [
      {
        id: "signup",
        user_id: "owner",
        page_id: pageId,
        type: "email_capture",
        content: { title: "Join", newsletterPublicationId: "pub" },
        x: 0,
        y: 4,
        w: 2,
        h: 2,
        position: 0,
      },
    ],
    commerce_products: [
      {
        id: "session",
        creator_id: "owner",
        kind: "coaching_call",
        status: "published",
        public_slug: "strategy",
        title: "Strategy",
        pricing_type: "free",
        settings: { durationMinutes: 30 },
      },
      {
        id: "guide",
        creator_id: "owner",
        kind: "digital_download",
        status: "published",
        public_slug: "guide",
        title: "Guide",
        pricing_type: "one_time",
        price_amount: 1900,
        currency: "usd",
        settings: {},
      },
      {
        id: "draft",
        creator_id: "owner",
        kind: "digital_download",
        status: "draft",
        title: "Secret draft",
      },
      {
        id: "foreign",
        creator_id: "other",
        kind: "coaching_call",
        status: "published",
        title: "Other creator",
      },
    ],
    booking_reviews: [
      {
        id: "review",
        creator_id: "owner",
        is_public: true,
        submitted_at: "2026-09-05",
        reviewer_name: "Ria",
        body: "Helpful",
        rating: 5,
      },
      {
        id: "private",
        creator_id: "owner",
        is_public: false,
        submitted_at: "2026-09-05",
        body: "Secret review",
      },
    ],
    newsletter_publications: [
      {
        id: "pub",
        creator_id: "owner",
        status: "published",
        title: "Studio Notes",
        slug: "studio-notes",
        "audience_campaigns.status": "published",
        "audience_campaigns.web_visibility": "public",
      },
      { id: "draft", creator_id: "owner", status: "draft", title: "Secret publication" },
    ],
    page_system_item_layouts: [
      { page_id: pageId, item_key: "session:session", x: 4, y: 2, w: 4, h: 2, position: 0 },
    ],
    custom_domains: [
      { user_id: "owner", hostname: "creator.example", status: "active", ssl_status: "active" },
    ],
  };
  const cached = new Map<string, Response>();
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => cached.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => {
        cached.set(request.url, response.clone());
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("loads the canonical Calendar canvas with signup blocks and the same filtered domain data once", async () => {
  const data = await getPublicBookingCalendar({ data: { username: "creator" } });
  expect(data?.page.id).toBe(pageId);
  expect(data?.systemLayout).toContainEqual({
    itemKey: "session:session",
    x: 4,
    y: 2,
    w: 4,
    h: 2,
    position: 0,
  });
  expect(data?.sessions).toMatchObject([{ id: "session", slug: "strategy", durationMinutes: 30 }]);
  expect(data?.reviews).toMatchObject([{ reviewerName: "Ria", rating: 5, body: "Helpful" }]);
  expect(data?.blocks[0].content).toEqual({ title: "Join" });
  expect(JSON.stringify(data)).not.toMatch(/Secret|Other creator/);
  expect(state.queries.filter((table) => table === "commerce_products")).toHaveLength(1);
});

it("does not reuse Bento-host Calendar chrome on a creator's custom domain", async () => {
  await getPublicBookingCalendar({ data: { username: "creator" } });
  state.host = "creator.example";
  const data = await getPublicBookingCalendar({ data: { username: "creator" } });
  expect(data?.chrome.customDomain).toBe("creator.example");
  expect(data?.chrome.pages[0].href).toBe("/calendar");
});

it("keeps Store and Newsletter payloads aligned with normalized published items", async () => {
  const store = await getPublicCommerceStore({ data: { username: "creator" } });
  if (!store || store.isStandalone) throw new Error("Expected a configured Store page");
  expect(store?.products.map((product) => product.id)).toEqual(["session", "guide"]);
  expect(store?.systemItems.map((item) => item.key)).toEqual(["product:session", "product:guide"]);
  const newsletter = await getPublicNewsletterPublications({ data: { username: "creator" } });
  expect(newsletter?.publications.map((publication) => publication.slug)).toEqual(["studio-notes"]);
  expect(newsletter?.systemItems.map((item) => item.key)).toEqual(["publication:pub"]);
  state.tables.pages[1].is_visible = false;
  expect(await getPublicCommerceStore({ data: { username: "creator" } })).toBeNull();
});

it("selects the canonical system UUID even when an older custom page uses the Store slug", async () => {
  state.tables.pages.unshift({
    id: "legacy-custom",
    user_id: "owner",
    slug: "store",
    name: "Old store",
    system: null,
    url: null,
    is_visible: true,
    position: -1,
  });
  const store = await getPublicCommerceStore({ data: { username: "creator" } });
  if (!store || store.isStandalone) throw new Error("Expected a configured Store page");
  expect(store?.page).toMatchObject({ id: `${pageId.slice(0, -1)}2`, system: "store" });
});

it("serves a standalone catalog when enabled without a Store page", async () => {
  state.tables.pages = state.tables.pages.filter((page) => page.system !== "store");
  const store = await getPublicCommerceStore({ data: { username: "creator" } });
  expect(store?.isStandalone).toBe(true);
  expect(store?.products.map((product) => product.id)).toEqual(["session", "guide"]);
  expect(store?.chrome.pages.find((page) => page.system === "store")).toMatchObject({
    id: "store-catalog",
    href: "/@creator/store",
  });
  expect(store?.chrome.creator).toMatchObject({ username: "creator" });
});

it("keeps the Store tab and catalog hidden until the creator adds the page", async () => {
  state.tables.pages = state.tables.pages.filter((page) => page.system !== "store");
  state.tables.profiles[0].store_page_enabled = false;
  expect(await getPublicCommerceStore({ data: { username: "creator" } })).toBeNull();
  const { loadPublicCreatorChrome } = await import("./public-creator-chrome.server");
  const chrome = await loadPublicCreatorChrome("owner");
  expect(chrome?.pages.some((page) => page.system === "store")).toBe(false);
});

it("keeps the legacy Store tab visible when enabled without a dedicated page", async () => {
  state.tables.pages = state.tables.pages.filter((page) => page.system !== "store");
  state.tables.commerce_products = [];
  const store = await getPublicCommerceStore({ data: { username: "creator" } });
  expect(store?.isStandalone).toBe(true);
  expect(store?.chrome.pages.find((page) => page.system === "store")?.id).toBe("store-catalog");
});

it("returns not found for a product on an unpublished creator page", async () => {
  state.tables.profiles[0].page_published = false;
  state.tables.commerce_products[1].kind = "digital_product";
  await expect(
    getPublicCommerceProduct({ data: { username: "creator", publicSlug: "guide" } }),
  ).resolves.toBeNull();
});

function addUnlistedSession() {
  state.tables.commerce_products.push({
    ...state.tables.commerce_products[0],
    id: "private-session",
    slug: "creator-private-session",
    public_slug: "private-session",
    title: "Private session",
    pricing_type: "free",
    price_amount: 0,
    noindex: false,
    description: "A session available only to people with the booking link.",
    settings: { durationMinutes: 30, calendarVisibility: "unlisted" },
  });
}

it("excludes unlisted sessions from public Store and Calendar listings", async () => {
  addUnlistedSession();
  const store = await getPublicCommerceStore({ data: { username: "creator" } });
  expect(store?.products.map((product) => product.id)).not.toContain("private-session");
  if (!store || store.isStandalone) throw new Error("Expected a configured public Store page");
  expect(store.systemItems.map((item) => item.key)).not.toContain("product:private-session");
  const calendar = await getPublicBookingCalendar({ data: { username: "creator" } });
  expect(calendar?.sessions.map((session) => session.id)).not.toContain("private-session");
});

it("excludes unlisted sessions from standalone public Store catalogs", async () => {
  addUnlistedSession();
  state.tables.pages = state.tables.pages.filter((page) => page.system !== "store");
  const store = await getPublicCommerceStore({ data: { username: "creator" } });
  expect(store?.isStandalone).toBe(true);
  expect(store?.products.map((product) => product.id)).not.toContain("private-session");
});

it("keeps an unlisted session accessible by its direct link with indexing disabled", async () => {
  addUnlistedSession();
  const result = await getPublicCommerceProduct({
    data: { username: "creator", publicSlug: "private-session" },
  });
  expect(result?.product).toMatchObject({ id: "private-session", noindex: true });
});

it.each(["localhost", "creator.example"])(
  "resolves all app pages on %s without leaking private sources",
  async (host) => {
    state.host = host;
    state.tables.pages = ["courses", "priority_dm", "community"].map((system, i) => ({
      id: `app-${i}`,
      user_id: "owner",
      system,
      slug: `__system_${system}`,
      name: system,
      position: i,
      is_visible: true,
      visibility_source: "manual",
      url: null,
    }));
    state.tables.pages.unshift({
      id: "legacy-custom",
      user_id: "owner",
      system: null,
      slug: "priority-dm",
      name: "Old page",
      position: 5,
      is_visible: true,
      url: null,
    });
    state.tables.commerce_products = ["course", "priority_dm", "paid_community", "membership"].map(
      (kind) => ({
        id: kind,
        creator_id: "owner",
        kind,
        status: "published",
        title: kind,
        public_slug: kind,
        settings: {
          lessons: [
            {
              title: "Public lesson",
              body: "PRIVATE_COURSE_BODY",
              url: "https://private.test/video",
            },
          ],
          requestToken: "PRIVATE_DM_TOKEN",
          memberEmails: ["PRIVATE_EMAIL"],
        },
      }),
    );
    for (const [slug, expectedKinds, id] of [
      ["courses", ["course"], "app-0"],
      ["priority-dm", ["priority_dm"], "app-1"],
      ["community", ["paid_community", "membership"], "app-2"],
    ] as const) {
      const result = await loadPublicProfileByUsername("creator", slug, host);
      expect(result?.page?.id).toBe(id);
      expect(result?.systemItems.map((item) => item.data.kind)).toEqual(expectedKinds);
      expect(result?.chrome.pages.find((page) => page.id === id)?.href).toBe(
        host === "localhost" ? `/@creator/${slug}` : `/${slug}`,
      );
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE_/);
      expect(result?.chrome.creator).not.toHaveProperty("email");
    }
    state.effectivePlan = "free";
    expect((await loadPublicProfileByUsername("creator", "courses", host))?.notFound).toBe(true);
  },
);

it("keeps ordinary custom page routing scoped to its requested slug", async () => {
  state.tables.pages.unshift(
    ...["first", "second"].map((slug) => ({
      id: `custom-${slug}`,
      user_id: "owner",
      name: slug,
      slug,
      system: null,
      is_visible: true,
      url: null,
      position: 0,
    })),
  );
  const result = await loadPublicProfileByUsername("creator", "second");
  expect(result?.activePageId).toBe("custom-second");
  expect(result?.activePageSlug).toBe("second");
});

it.each(["calendar", "store"] as const)(
  "serves a manually added %s page and its offers on a fresh profile",
  async (system) => {
    Object.assign(state.tables.profiles[0], {
      calendar_page_enabled: false,
      store_page_enabled: false,
    });
    state.tables.pages.find((page) => page.system === system).visibility_source = "manual";
    const result =
      system === "calendar"
        ? await getPublicBookingCalendar({ data: { username: "creator" } })
        : await getPublicCommerceStore({ data: { username: "creator" } });
    expect(result).not.toBeNull();
    expect(result && "systemItems" in result ? result.systemItems.length : 0).toBeGreaterThan(0);
  },
);

it.each(["courses", "priority-dm", "community"])(
  "keeps an existing custom %s URL when its app has not been added",
  async (slug) => {
    state.tables.pages.push({
      id: "legacy-custom",
      user_id: "owner",
      system: null,
      name: "Legacy page",
      slug,
      is_visible: true,
      url: null,
      position: 4,
    });
    const result = await loadPublicProfileByUsername("creator", slug);
    expect(result?.activePageId).toBe("legacy-custom");
    expect(result?.activePageSlug).toBe(slug);
    expect(result?.systemItems).toEqual([]);
  },
);

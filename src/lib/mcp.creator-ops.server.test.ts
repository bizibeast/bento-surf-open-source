import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { getPlan } from "./plan.server";
import { requireCreatorStorePaymentSetup } from "./payment-connection-policy.server";
import { verifyCommerceProductAssets } from "./commerce-assets.server";

vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
vi.mock("./plan.server", () => ({
  getPlan: vi.fn().mockResolvedValue("store"),
  requirePlanEntitlement: vi.fn(),
}));
vi.mock("./commerce-assets.server", () => ({ verifyCommerceProductAssets: vi.fn() }));
vi.mock("./commerce.functions", async (original) => ({
  ...(await original<any>()),
  uniqueProductSlug: vi.fn().mockResolvedValue("guide"),
  uniquePublicProductSlug: vi.fn().mockResolvedValue("guide"),
  validateCommerceProductPublication: vi.fn(),
}));
vi.mock("./payment-connection-policy.server", () => ({
  requireCreatorStorePaymentSetup: vi.fn(),
}));
const { adminFrom } = vi.hoisted(() => ({ adminFrom: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: adminFrom },
}));
import {
  getStoreWorkspace,
  mutateAudience,
  mutateBlock,
  mutateCalendar,
  mutatePage,
  updateCreatorProfile,
  getProfileWorkspace,
  mutateProduct,
  mutateDiscount,
  mutateOrderBump,
  mergeMcpBlockContent,
  mergeMcpProductDraft,
  type CreatorMcpContext,
} from "./mcp.creator-ops.server";

const context: CreatorMcpContext = {
  userId: "00000000-0000-4000-8000-000000000001",
  supabase: {} as SupabaseClient<Database>,
};

describe("native MCP PWYW growth-rule boundaries", () => {
  const primaryId = "10000000-0000-4000-8000-000000000001";
  const bumpId = "10000000-0000-4000-8000-000000000002";
  const ruleId = "10000000-0000-4000-8000-000000000003";
  let products: Record<string, any>[];
  let writes: Array<{ table: string; value: Record<string, unknown> }>;
  const pwyw = { payWhatYouWant: { minimumAmount: 500, maximumAmount: null } };
  const bumpInput = {
    action: "save",
    primaryProductId: primaryId,
    bumpProductId: bumpId,
    headline: "Add the extra guide",
    isActive: true,
  };
  const discountInput = {
    action: "save",
    productId: bumpId,
    code: "SAVE10",
    discountType: "percent",
    discountValue: 1000,
    isActive: true,
  };
  beforeEach(() => {
    writes = [];
    products = [primaryId, bumpId].map((id) => ({
      id,
      creator_id: context.userId,
      kind: "course",
      status: "published",
      pricing_type: "one_time",
      price_amount: id === primaryId ? 2000 : 500,
      currency: "usd",
      inventory_limit: null,
      sales_count: 0,
      settings: {},
    }));
    adminFrom.mockReset().mockImplementation((table: string) => {
      const filters: Array<[string, unknown]> = [];
      let columns = "*";
      let mutation: Record<string, unknown> | undefined;
      const execute = async () => {
        if (mutation) return { data: { id: ruleId, ...mutation }, error: null };
        const rows =
          table === "commerce_products"
            ? products
            : [{ id: context.userId, commerce_payment_provider: "stripe" }];
        const row = rows.find((candidate) =>
          filters.every(([key, value]) => candidate[key] === value),
        );
        return {
          data: row
            ? columns === "*"
              ? row
              : Object.fromEntries(columns.split(",").map((key) => [key.trim(), row[key.trim()]]))
            : null,
          error: null,
        };
      };
      const query = {
        select: (value: string) => {
          columns = value;
          return query;
        },
        eq: (key: string, value: unknown) => {
          filters.push([key, value]);
          return query;
        },
        insert: (value: Record<string, unknown>) => {
          mutation = value;
          writes.push({ table, value });
          return query;
        },
        update: (value: Record<string, unknown>) => {
          mutation = value;
          writes.push({ table, value });
          return query;
        },
        maybeSingle: execute,
        single: execute,
      };
      return query;
    });
  });

  it.each([undefined, ruleId])(
    "rejects activating a PWYW secondary bump, including existing rule %s",
    async (id) => {
      products[1].settings = pwyw;
      await expect(
        mutateOrderBump(context, { ...bumpInput, ...(id ? { id } : {}) }),
      ).rejects.toThrow(/pay.what.you.want|purchased separately/i);
      expect(writes).toEqual([]);
    },
  );

  it("allows deactivating an existing rule whose secondary product now requires a chosen amount", async () => {
    products[1].settings = pwyw;
    await expect(
      mutateOrderBump(context, { ...bumpInput, id: ruleId, isActive: false }),
    ).resolves.toMatchObject({ is_active: false });
    expect(writes).toHaveLength(1);
  });

  it("allows fixed extras above a PWYW primary amount", async () => {
    products[0].settings = { payWhatYouWant: { minimumAmount: 2000, maximumAmount: 3000 } };
    await expect(mutateOrderBump(context, bumpInput)).resolves.toMatchObject({
      is_active: true,
      bump_product_id: bumpId,
    });
  });

  it("uses the shared secondary intake rule for required priority messages", async () => {
    products[1].kind = "priority_dm";
    await expect(mutateOrderBump(context, bumpInput)).rejects.toThrow(
      /priority|purchased separately/i,
    );
    expect(writes).toEqual([]);
  });

  it.each([undefined, ruleId])(
    "rejects an active product-specific PWYW discount, including existing code %s",
    async (id) => {
      products[1].settings = pwyw;
      await expect(
        mutateDiscount(context, { ...discountInput, ...(id ? { id } : {}) }),
      ).rejects.toThrow(/pay.what.you.want|discount/i);
      expect(writes).toEqual([]);
    },
  );

  it("allows deactivating an existing PWYW product-specific discount", async () => {
    products[1].settings = pwyw;
    await expect(
      mutateDiscount(context, { ...discountInput, id: ruleId, isActive: false }),
    ).resolves.toMatchObject({ is_active: false });
    expect(writes).toHaveLength(1);
  });

  it.each(["usd", "eur"])(
    "allows disabling a historical %s fixed coupon after the PWYW minimum drops below its value",
    async (currency) => {
      products[1].price_amount = 100;
      products[1].settings = { payWhatYouWant: { minimumAmount: 100, maximumAmount: null } };
      await expect(
        mutateDiscount(context, {
          ...discountInput,
          id: ruleId,
          discountType: "fixed",
          discountValue: 500,
          currency,
          isActive: false,
        }),
      ).resolves.toMatchObject({ is_active: false, discount_value: 500, currency });
      expect(writes).toHaveLength(1);
    },
  );

  it.each(["usd", "eur"])(
    "continues rejecting an active historical %s coupon against a cheaper fixed product",
    async (currency) => {
      products[1].price_amount = 100;
      await expect(
        mutateDiscount(context, {
          ...discountInput,
          id: ruleId,
          discountType: "fixed",
          discountValue: 500,
          currency,
        }),
      ).rejects.toThrow(/positive checkout|use USD/i);
      expect(writes).toEqual([]);
    },
  );

  it("keeps creator-wide discounts available for ordinary products", async () => {
    products[1].settings = pwyw;
    await expect(
      mutateDiscount(context, { ...discountInput, productId: null }),
    ).resolves.toMatchObject({ product_id: null, is_active: true });
    expect(adminFrom).not.toHaveBeenCalledWith("commerce_products");
  });
});

describe("MCP owned-page behavior", () => {
  beforeEach(() => vi.mocked(getPlan).mockReset().mockResolvedValue("store"));
  function clientFor(pageRows: any[] = []) {
    const rows: Record<string, any[]> = {
      pages: pageRows,
      blocks: [],
      newsletter_publications: [],
      profiles: [
        {
          id: context.userId,
          username: "owner",
          commerce_default_currency: "usd",
          calendar_page_enabled: false,
          calendar_page_name: "Calendar",
        },
      ],
    };
    const calls: any[] = [];
    const client = {
      from: (table: string) => {
        const state: any = { table, filters: [], action: "select" };
        calls.push(state);
        const result = () => {
          let matches = (rows[table] ?? []).filter((row) =>
            state.filters.every(([key, value]: any[]) =>
              Array.isArray(value) ? value.includes(row[key]) : row[key] === value,
            ),
          );
          if (state.desc) matches = [...matches].sort((a, b) => b.position - a.position);
          if (state.action === "insert") {
            const row = { id: "22222222-2222-4222-8222-222222222222", ...state.value };
            rows[table].push(row);
            matches = [row];
          }
          if (state.action === "update") matches.forEach((row) => Object.assign(row, state.value));
          if (state.action === "delete")
            rows[table] = rows[table].filter((row) => !matches.includes(row));
          return {
            data: state.single
              ? matches[0]
                ? { ...matches[0] }
                : null
              : matches.map((row) => ({ ...row })),
            count: matches.length,
            error: null,
          };
        };
        const query: any = {
          select: () => query,
          eq: (key: string, value: any) => {
            state.filters.push([key, value]);
            return query;
          },
          is: (key: string, value: any) => {
            state.filters.push([key, value]);
            return query;
          },
          neq: () => query,
          in: (key: string, value: any) => {
            state.filters.push([key, value]);
            return query;
          },
          order: (_key: string, options: any) => {
            state.desc = options?.ascending === false;
            return query;
          },
          limit: () => query,
          update: (value: any) => {
            state.action = "update";
            state.value = value;
            return query;
          },
          insert: (value: any) => {
            state.action = "insert";
            state.value = value;
            return query;
          },
          delete: () => {
            state.action = "delete";
            return query;
          },
          single: async () => {
            state.single = true;
            return result();
          },
          maybeSingle: async () => {
            state.single = true;
            return result();
          },
          then: (resolve: any) => Promise.resolve(result()).then(resolve),
        };
        return query;
      },
    };
    return {
      ctx: { ...context, supabase: client as unknown as SupabaseClient<Database> },
      rows,
      calls,
    };
  }
  const systemRow = () => ({
    id: "11111111-1111-4111-8111-111111111111",
    user_id: context.userId,
    system: "calendar",
    visibility_source: "auto",
    is_visible: true,
    slug: "__system_calendar",
    name: "Calendar",
    position: 3,
    url: null,
  });

  it("rejects system deletion and preserves its row", async () => {
    const test = clientFor([systemRow()]);
    await expect(mutatePage(test.ctx, { action: "delete", id: systemRow().id })).rejects.toThrow(
      "Hide system pages from their page settings.",
    );
    expect(test.rows.pages).toHaveLength(1);
  });
  it("renames a system label without rewriting its slug", async () => {
    const test = clientFor([systemRow()]);
    await expect(
      mutatePage(test.ctx, { action: "rename", id: systemRow().id, name: "Office hours" }),
    ).resolves.toMatchObject({ name: "Office hours", slug: "__system_calendar" });
  });
  it("excludes system and external rows from hosted quotas and permits external links at the limit", async () => {
    vi.mocked(getPlan).mockResolvedValueOnce("free").mockResolvedValueOnce("free");
    const test = clientFor([
      systemRow(),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `external-${i}`,
        user_id: context.userId,
        system: null,
        url: "https://example.com",
        slug: `external-${i}`,
        position: i + 4,
      })),
    ]);
    await expect(mutatePage(test.ctx, { action: "create", name: "About" })).resolves.toMatchObject({
      slug: "about",
      position: 10,
    });
    test.rows.pages.push(
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `hosted-${i}`,
        user_id: context.userId,
        system: null,
        url: null,
        slug: `hosted-${i}`,
        position: 11 + i,
      })),
    );
    await expect(
      mutatePage(test.ctx, { action: "create", name: "Outside", url: "https://example.org" }),
    ).resolves.toMatchObject({ url: "https://example.org" });
  });
  it("synchronizes MCP calendar visibility and name into the same owned row", async () => {
    const test = clientFor([systemRow()]);
    adminFrom.mockImplementation(test.ctx.supabase.from);
    await mutateCalendar(test.ctx, { action: "set_public_page", enabled: true });
    expect(test.rows.pages[0]).toMatchObject({ is_visible: true });
    await mutateCalendar(test.ctx, { action: "rename_public_page", name: "Office hours" });
    expect(test.rows.pages[0]).toMatchObject({ name: "Office hours", slug: "__system_calendar" });
  });

  it("honors deliberate MCP Calendar visibility after a manual Link choice", async () => {
    const test = clientFor([{ ...systemRow(), visibility_source: "manual", is_visible: false }]);
    adminFrom.mockImplementation(test.ctx.supabase.from);
    await mutateCalendar(test.ctx, { action: "set_public_page", enabled: true });
    expect(test.rows.pages[0]).toMatchObject({ is_visible: true, visibility_source: "manual" });
    await mutateCalendar(test.ctx, { action: "set_public_page", enabled: false });
    expect(test.rows.pages[0]).toMatchObject({ is_visible: false, visibility_source: "manual" });
  });

  it("renames an MCP Calendar label without changing manual Link visibility", async () => {
    const test = clientFor([{ ...systemRow(), visibility_source: "manual", is_visible: true }]);
    adminFrom.mockImplementation(test.ctx.supabase.from);
    expect(test.rows.profiles[0].calendar_page_enabled).toBe(false);
    await mutateCalendar(test.ctx, { action: "rename_public_page", name: "Book time" });
    expect(test.rows.pages[0]).toMatchObject({
      name: "Book time",
      is_visible: true,
      visibility_source: "manual",
    });
  });

  it.each([true, false])(
    "keeps manual Newsletter visibility %s while MCP signup blocks change",
    async (visible) => {
      const test = clientFor([
        {
          ...systemRow(),
          system: "newsletter",
          slug: "__system_newsletter",
          visibility_source: "manual",
          is_visible: visible,
        },
      ]);
      test.rows.newsletter_publications.push({
        id: systemRow().id,
        creator_id: context.userId,
        status: "published",
      });
      const block = (await mutateBlock(test.ctx, {
        action: "create",
        type: "email_capture",
        content: { newsletterPublicationId: systemRow().id },
      })) as { id: string };
      expect(test.rows.pages[0].is_visible).toBe(visible);
      await mutateBlock(test.ctx, { action: "delete", id: block.id });
      expect(test.rows.pages[0].is_visible).toBe(visible);
    },
  );

  it.each(["update", "delete"])(
    "reconciles MCP homepage signup creation and %s",
    async (action) => {
      const test = clientFor([
        { ...systemRow(), system: "newsletter", slug: "__system_newsletter", is_visible: false },
      ]);
      test.rows.newsletter_publications.push({
        id: systemRow().id,
        creator_id: context.userId,
        status: "published",
      });
      const block = (await mutateBlock(test.ctx, {
        action: "create",
        type: "email_capture",
        content: { newsletterPublicationId: systemRow().id },
      })) as any;
      expect(test.rows.pages[0].is_visible).toBe(true);
      await mutateBlock(test.ctx, {
        action,
        id: block.id,
        ...(action === "update" ? { content: { newsletterPublicationId: null } } : {}),
      });
      expect(test.rows.pages[0].is_visible).toBe(false);
    },
  );

  it("uses the shared Store gate and owned row for MCP profile updates", async () => {
    const test = clientFor([
      { ...systemRow(), system: "store", slug: "__system_store", is_visible: false },
    ]);
    vi.mocked(getPlan).mockResolvedValueOnce("free");
    await expect(updateCreatorProfile(test.ctx, { store_page_enabled: true })).rejects.toThrow(
      "Upgrade",
    );
    expect(test.rows.pages[0].is_visible).toBe(false);
    vi.mocked(getPlan).mockResolvedValueOnce("store");
    await updateCreatorProfile(test.ctx, { store_page_enabled: true });
    expect(test.rows.profiles[0].store_page_enabled).toBe(true);
    expect(test.rows.pages[0].is_visible).toBe(true);
    await updateCreatorProfile(test.ctx, { store_page_enabled: false });
    expect(test.rows.pages[0].is_visible).toBe(false);
  });

  it("manages app navigation through the shared entitlement gate and preserves owned page identity", async () => {
    const own = {
      ...systemRow(),
      system: "store",
      slug: "__system_store",
      name: "My shop",
      is_visible: false,
    };
    const foreign = {
      ...own,
      id: "99999999-9999-4999-8999-999999999999",
      user_id: "another-creator",
      is_visible: true,
    };
    const test = clientFor([foreign, own]);
    vi.mocked(getPlan).mockResolvedValueOnce("free");
    await expect(
      mutatePage(test.ctx, { action: "set_app_visibility", system: "store", visible: true }),
    ).rejects.toThrow(/Upgrade/);
    expect(own.is_visible).toBe(false);
    vi.mocked(getPlan).mockResolvedValueOnce("store");
    await expect(
      mutatePage(test.ctx, { action: "set_app_visibility", system: "store", visible: true }),
    ).resolves.toMatchObject({
      id: own.id,
      slug: own.slug,
      name: "My shop",
      is_visible: true,
      visibility_source: "manual",
    });
    vi.mocked(getPlan).mockResolvedValue("free");
    await mutatePage(test.ctx, { action: "set_app_visibility", system: "store", visible: false });
    expect(test.rows.pages).toHaveLength(2);
    expect(own).toMatchObject({ id: systemRow().id, slug: "__system_store", is_visible: false });
    expect(foreign.is_visible).toBe(true);
  });

  it("uses the shared app-page URL conflict check before showing Community", async () => {
    const test = clientFor([
      { id: "existing", user_id: context.userId, system: null, slug: "community" },
    ]);
    vi.mocked(getPlan).mockResolvedValueOnce("store");
    await expect(
      mutatePage(test.ctx, { action: "set_app_visibility", system: "community", visible: true }),
    ).rejects.toThrow(/Rename your existing/);
    expect(test.rows.pages).toHaveLength(1);
  });

  it("uses hosted-only counts in the MCP profile workspace", async () => {
    const test = clientFor([
      systemRow(),
      { id: "external", user_id: context.userId, system: null, url: "https://example.org" },
      { id: "hosted", user_id: context.userId, system: null, url: null },
    ]);
    adminFrom.mockImplementation(test.ctx.supabase.from);
    const result = await getProfileWorkspace(test.ctx);
    expect(test.calls.find((call) => call.table === "pages").filters).toEqual([
      ["user_id", context.userId],
      ["system", null],
      ["url", null],
    ]);
    expect(result.usage.pages).toBe(2);
  });
});

describe("Bento MCP creator-operation validation", () => {
  beforeEach(() => adminFrom.mockReset());

  it("loads all publications and scopes the selected Email Marketing workspace", async () => {
    const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
    const rows: Record<string, unknown[]> = {
      newsletter_publications: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          title: "Studio Notes",
          is_default: true,
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          title: "Product Notes",
          is_default: false,
        },
      ],
      audience_lists: [],
      audience_campaigns: [],
    };
    adminFrom.mockImplementation((table: string) => {
      const state = { table, filters: [] as Array<[string, unknown]> };
      calls.push(state);
      const query: Record<string, unknown> = {
        select: vi.fn(() => query),
        eq: vi.fn((column: string, value: unknown) => {
          state.filters.push([column, value]);
          return query;
        }),
        neq: vi.fn(() => query),
        order: vi.fn(() => query),
        limit: vi.fn(() => query),
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: rows[table] ?? [], error: null }),
      };
      return query;
    });

    await expect(
      getStoreWorkspace(context, "22222222-2222-4222-8222-222222222222"),
    ).resolves.toMatchObject({
      publications: [
        { id: "11111111-1111-4111-8111-111111111111" },
        { id: "22222222-2222-4222-8222-222222222222" },
      ],
      selectedPublicationId: "22222222-2222-4222-8222-222222222222",
    });
    expect(
      calls.filter((call) => ["audience_lists", "audience_campaigns"].includes(call.table)),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filters: expect.arrayContaining([
            ["publication_id", "22222222-2222-4222-8222-222222222222"],
          ]),
        }),
      ]),
    );
  });

  it("creates a list only inside an owned publication", async () => {
    const inserted: unknown[] = [];
    adminFrom.mockImplementation((table: string) => {
      const query: Record<string, unknown> = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        neq: vi.fn(() => query),
        maybeSingle: vi.fn().mockResolvedValue({
          data:
            table === "newsletter_publications"
              ? { id: "11111111-1111-4111-8111-111111111111" }
              : null,
          error: null,
        }),
        insert: vi.fn((value: unknown) => {
          inserted.push(value);
          return query;
        }),
        single: vi.fn().mockResolvedValue({
          data: {
            id: "22222222-2222-4222-8222-222222222222",
            publication_id: "11111111-1111-4111-8111-111111111111",
          },
          error: null,
        }),
      };
      return query;
    });

    await expect(
      mutateAudience(context, {
        action: "create_list",
        publicationId: "11111111-1111-4111-8111-111111111111",
        name: "Readers",
      }),
    ).resolves.toMatchObject({ publication_id: "11111111-1111-4111-8111-111111111111" });
    expect(inserted).toContainEqual(
      expect.objectContaining({
        publication_id: "11111111-1111-4111-8111-111111111111",
      }),
    );
  });

  it("rejects a publication-scoped audience mutation before touching its resource when unowned", async () => {
    const touched: unknown[] = [];
    adminFrom.mockImplementation((table: string) => {
      touched.push(table);
      const query: Record<string, unknown> = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        neq: vi.fn(() => query),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
      return query;
    });

    await expect(
      mutateAudience(context, {
        action: "delete_list",
        id: "22222222-2222-4222-8222-222222222222",
        publicationId: "99999999-9999-4999-8999-999999999999",
      }),
    ).rejects.toThrow("Publication not found");
    expect(touched).toEqual(["newsletter_publications"]);
  });
  it("merges partial block and product updates without erasing undisclosed state", () => {
    expect(
      mergeMcpBlockContent({ title: "Old", url: "https://example.com" }, { title: "New" }),
    ).toEqual({ title: "New", url: "https://example.com" });
    expect(
      mergeMcpProductDraft(
        {
          kind: "digital_product",
          title: "Guide",
          subtitle: "",
          description: "Original",
          cover_url: null,
          pricing_type: "one_time",
          price_amount: 1000,
          currency: "usd",
          billing_interval: null,
          cta_label: "Buy",
          settings: { files: [{ id: "private-file" }], thankYou: "Thanks" },
          inventory_limit: null,
          noindex: true,
        },
        { description: "Updated", settings: { thankYou: "New thanks" } },
      ),
    ).toMatchObject({
      title: "Guide",
      description: "Updated",
      noindex: true,
      settings: { files: [{ id: "private-file" }], thankYou: "New thanks" },
    });
  });

  it("rejects unsafe block content before touching storage", async () => {
    await expect(
      mutateBlock(context, {
        action: "create",
        type: "generic_link",
        content: { url: "javascript:alert(1)" },
      }),
    ).rejects.toThrow("unsafe value");
  });

  it("applies the existing product-kind pricing rules", async () => {
    await expect(
      mutateProduct(context, {
        action: "create",
        addToBento: false,
        product: {
          kind: "lead_form",
          title: "Apply",
          pricing_type: "one_time",
          price_amount: 100,
          currency: "usd",
          cta_label: "Apply",
          settings: {},
        },
      }),
    ).rejects.toThrow("always free");
  });

  it("rejects newsletter creation before generic MCP commerce storage", async () => {
    const from = vi.fn(() => {
      throw new Error("Generic MCP commerce storage reached.");
    });

    await expect(
      mutateProduct(
        { ...context, supabase: { from } as never },
        {
          action: "create",
          addToBento: false,
          product: {
            kind: "newsletter",
            title: "Studio Notes paid newsletter",
            subtitle: "Paid newsletter",
            description: "Paid Studio Notes.",
            cover_url: null,
            pricing_type: "subscription",
            price_amount: 900,
            currency: "usd",
            billing_interval: "month",
            cta_label: "Subscribe",
            settings: {
              newsletterPublicationId: "11111111-1111-4111-8111-111111111111",
            },
            inventory_limit: null,
            noindex: false,
          },
        },
      ),
    ).rejects.toThrow("Manage paid newsletters in Email Marketing.");
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects pricing updates when the owned MCP product is a newsletter", async () => {
    const update = vi.fn();
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: "55555555-5555-4555-8555-555555555555",
          creator_id: context.userId,
          kind: "newsletter",
          title: "Studio Notes paid newsletter",
          subtitle: "Paid newsletter",
          description: "Paid Studio Notes.",
          cover_url: null,
          pricing_type: "subscription",
          price_amount: 900,
          currency: "usd",
          billing_interval: "month",
          cta_label: "Subscribe",
          settings: {
            newsletterPublicationId: "11111111-1111-4111-8111-111111111111",
          },
          inventory_limit: null,
          noindex: false,
          status: "draft",
        },
        error: null,
      }),
      update,
    };
    const from = vi.fn(() => query);

    await expect(
      mutateProduct(
        { ...context, supabase: { from } as never },
        {
          action: "update",
          id: "55555555-5555-4555-8555-555555555555",
          product: {
            price_amount: 1,
            currency: "eur",
            billing_interval: "year",
          },
        },
      ),
    ).rejects.toThrow("Manage paid newsletters in Email Marketing.");
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    { action: "delete", productId: "55555555-5555-4555-8555-555555555555" },
    { action: "add_to_page", productId: "55555555-5555-4555-8555-555555555555" },
    {
      action: "set_status",
      id: "55555555-5555-4555-8555-555555555555",
      status: "archived",
    },
  ])("rejects generic MCP $action for a newsletter before mutation", async (input) => {
    const product = {
      id: "55555555-5555-4555-8555-555555555555",
      creator_id: context.userId,
      kind: "newsletter",
      settings: {},
      status: "published",
    };
    const update = vi.fn();
    let selectedColumns = "*";
    const selectedProduct = () =>
      selectedColumns === "*" || selectedColumns.split(",").includes("kind")
        ? product
        : { id: product.id, settings: product.settings };
    const query = {
      select: vi.fn((columns: string) => {
        selectedColumns = columns;
        return query;
      }),
      eq: vi.fn(() => query),
      maybeSingle: vi.fn(async () => ({ data: selectedProduct(), error: null })),
      single: vi.fn(async () => ({ data: selectedProduct(), error: null })),
      update,
    };
    const from = vi.fn(() => query);
    const rpc = vi.fn();

    await expect(
      mutateProduct({ ...context, supabase: { from, rpc } as never }, input),
    ).rejects.toThrow("Manage paid newsletters in Email Marketing.");
    expect(update).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid page and calendar inputs before database access", async () => {
    await expect(mutatePage(context, { action: "create", name: "x".repeat(41) })).rejects.toThrow();
    await expect(
      mutateCalendar(context, {
        action: "save_availability",
        availability: {
          timezone: "Not/AZone",
          weeklyRules: [],
          dateOverrides: [],
          minimumNoticeMinutes: 0,
          maximumDaysAhead: 30,
          bufferBeforeMinutes: 0,
          bufferAfterMinutes: 0,
          slotIntervalMinutes: 30,
        },
      }),
    ).rejects.toThrow("valid timezone");
  });
});

describe("MCP commerce executor parity", () => {
  const productId = "77777777-7777-4777-8777-777777777777";
  function productRow(overrides: Record<string, unknown> = {}) {
    return {
      id: productId,
      creator_id: context.userId,
      kind: "course",
      title: "Complete course",
      subtitle: "Keep this subtitle",
      description: "Keep the long description",
      cover_url: "https://example.com/cover.png",
      pricing_type: "free",
      price_amount: 0,
      currency: "eur",
      billing_interval: null,
      cta_label: "Enroll",
      inventory_limit: 17,
      noindex: true,
      status: "draft",
      settings: {
        calendarVisibility: "unlisted",
        files: [{ id: "asset", key: "private/course-file" }],
        lessons: [{ id: "lesson", title: "Welcome", url: "https://example.com/lesson" }],
        buyerQuestions: ["What are your goals?"],
        thankYou: "Original thanks",
      },
      ...overrides,
    };
  }
  function database(products: any[] = [], currency = "usd") {
    const rows: Record<string, any[]> = {
      profiles: [
        { id: context.userId, username: "owner", commerce_default_currency: currency },
        { id: "foreign", username: "another", commerce_default_currency: "gbp" },
      ],
      commerce_products: products,
      blocks: [],
      pages: [],
    };
    const calls: any[] = [];
    const from = (table: string) => {
      const call: any = { table, filters: [], action: "select" };
      calls.push(call);
      const result = () => {
        let selected = (rows[table] || []).filter((r) =>
          call.filters.every(([key, value]: any) => r[key] === value),
        );
        if (call.action === "insert") {
          selected = [{ id: productId, ...call.value }];
          rows[table].push(selected[0]);
        }
        if (call.action === "update") selected.forEach((r) => Object.assign(r, call.value));
        if (call.action === "delete")
          rows[table] = rows[table].filter((r) => !selected.includes(r));
        return {
          data: call.single
            ? selected[0]
              ? { ...selected[0] }
              : null
            : selected.map((r) => ({ ...r })),
          error: null,
        };
      };
      const q: any = {
        select: (columns: string) => {
          call.columns = columns;
          return q;
        },
        eq: (key: string, value: unknown) => {
          call.filters.push([key, value]);
          return q;
        },
        is: (key: string, value: unknown) => {
          call.filters.push([key, value]);
          return q;
        },
        update: (value: unknown) => {
          call.action = "update";
          call.value = value;
          return q;
        },
        insert: (value: unknown) => {
          call.action = "insert";
          call.value = value;
          return q;
        },
        delete: () => {
          call.action = "delete";
          return q;
        },
        order: () => q,
        limit: () => q,
        single: async () => {
          call.single = true;
          return result();
        },
        maybeSingle: async () => {
          call.single = true;
          return result();
        },
        then: (resolve: any) => Promise.resolve(result()).then(resolve),
      };
      return q;
    };
    return { rows, calls, ctx: { ...context, supabase: { from } as never } };
  }
  const draft = (overrides: Record<string, unknown> = {}) => ({
    kind: "digital_product",
    title: "Guide",
    pricing_type: "free",
    price_amount: 0,
    cta_label: "Download",
    ...overrides,
  });
  beforeEach(() => {
    vi.mocked(getPlan).mockReset().mockResolvedValue("store");
    vi.mocked(requireCreatorStorePaymentSetup)
      .mockReset()
      .mockRejectedValue(new Error("Connect a payment provider"));
    vi.mocked(verifyCommerceProductAssets).mockClear();
  });

  it.each([
    { pricing_type: "one_time", billing_interval: null },
    { pricing_type: "subscription", billing_interval: "month" },
  ])(
    "clears PWYW explicitly on update to $pricing_type while preserving delivery settings",
    async (pricing) => {
      const current: any = productRow({ pricing_type: "one_time", price_amount: 500 });
      current.settings = {
        ...current.settings,
        website: { sections: [{ id: "intro", title: "Welcome", body: "Keep this section" }] },
        payWhatYouWant: { minimumAmount: 500, maximumAmount: 2500 },
      };
      const expectedSettings = structuredClone(current.settings);
      delete expectedSettings.payWhatYouWant;
      const test = database([current]);
      const updated = await mutateProduct(test.ctx, {
        action: "update",
        id: productId,
        product: { ...pricing, price_amount: 1200, settings: { payWhatYouWant: null } },
      });
      expect(updated).toMatchObject({ ...pricing, price_amount: 1200, currency: "eur" });
      expect(updated.settings).toEqual(expectedSettings);
      expect(updated.settings).not.toHaveProperty("payWhatYouWant");
      expect(verifyCommerceProductAssets).toHaveBeenCalledWith(
        context.userId,
        "course",
        expectedSettings,
      );
    },
  );

  it.each([
    { title: "Renamed PWYW course" },
    { price_amount: 500 },
    { settings: { thankYou: "New thanks" } },
  ])("retains PWYW configuration when a partial update omits its key: %j", async (patch) => {
    const current: any = productRow({ pricing_type: "one_time", price_amount: 500 });
    const payWhatYouWant = { minimumAmount: 500, maximumAmount: 2500 };
    current.settings = { ...current.settings, payWhatYouWant };
    const test = database([current]);
    const updated = await mutateProduct(test.ctx, {
      action: "update",
      id: productId,
      product: patch,
    });
    expect(updated.settings.payWhatYouWant).toEqual(payWhatYouWant);
    expect(updated).toMatchObject(patch);
  });

  it("retains PWYW validation when a price-only update no longer matches the minimum", async () => {
    const current: any = productRow({ pricing_type: "one_time", price_amount: 500 });
    current.settings = {
      ...current.settings,
      payWhatYouWant: { minimumAmount: 500, maximumAmount: null },
    };
    const test = database([current]);
    await expect(
      mutateProduct(test.ctx, { action: "update", id: productId, product: { price_amount: 1000 } }),
    ).rejects.toThrow(/minimum/i);
    expect(test.calls.some((call) => call.action === "update")).toBe(false);
  });

  it("rejects a null PWYW setting on creation rather than treating it as a clear command", async () => {
    const test = database();
    await expect(
      mutateProduct(test.ctx, {
        action: "create",
        addToBento: false,
        product: draft({
          pricing_type: "one_time",
          price_amount: 500,
          currency: "usd",
          settings: { payWhatYouWant: null },
        }),
      }),
    ).rejects.toThrow(/minimum|positive/i);
    expect(test.calls.some((call) => call.action === "insert")).toBe(false);
  });

  it.each([{ title: "Renamed course" }, { settings: { thankYou: "New thanks" } }])(
    "preserves omitted product data for executor patch %j",
    async (patch) => {
      const current = productRow();
      const expected = structuredClone(current);
      const test = database([current]);
      const updated = await mutateProduct(test.ctx, {
        action: "update",
        id: productId,
        product: patch,
      });
      expect(updated).toMatchObject({
        currency: "eur",
        subtitle: expected.subtitle,
        description: expected.description,
        cover_url: expected.cover_url,
        inventory_limit: 17,
        noindex: true,
        settings: {
          calendarVisibility: "unlisted",
          files: expected.settings.files,
          lessons: expected.settings.lessons,
          buyerQuestions: expected.settings.buyerQuestions,
        },
      });
      expect(updated).toMatchObject(patch);
      expect(verifyCommerceProductAssets).toHaveBeenCalledWith(
        context.userId,
        "course",
        expect.objectContaining({ lessons: expected.settings.lessons }),
      );
      expect(requireCreatorStorePaymentSetup).not.toHaveBeenCalled();
      expect(
        test.calls.find((c) => c.action === "update" && c.table === "commerce_products").filters,
      ).toEqual([
        ["id", productId],
        ["creator_id", context.userId],
      ]);
    },
  );

  it.each([
    { currency: undefined, expected: "inr" },
    { currency: "cad", expected: "cad" },
  ])("uses account currency with explicit override $currency", async ({ currency, expected }) => {
    const test = database([], "inr");
    const result = await mutateProduct(test.ctx, {
      action: "create",
      product: draft(currency ? { currency } : {}),
      addToBento: false,
    });
    expect(result.product.currency).toBe(expected);
    expect(result.product.status).toBe("published");
    expect(requireCreatorStorePaymentSetup).not.toHaveBeenCalled();
    const currencyReads = test.calls.filter(
      (c) => c.table === "profiles" && c.columns === "commerce_default_currency",
    );
    expect(currencyReads).toHaveLength(currency ? 0 : 1);
    for (const read of currencyReads) expect(read.filters).toEqual([["id", context.userId]]);
  });

  it("creates a free product and its Bento block without payment setup", async () => {
    const test = database();
    const result = await mutateProduct(test.ctx, {
      action: "create",
      product: draft(),
      addToBento: true,
    });
    expect(result.product).toMatchObject({
      currency: "usd",
      pricing_type: "free",
      status: "published",
    });
    expect(result.block).toMatchObject({ type: "commerce", user_id: context.userId });
    expect(requireCreatorStorePaymentSetup).not.toHaveBeenCalled();
  });

  it("adds a free product to the owned Bento page without payment setup", async () => {
    const test = database([productRow()]);
    await expect(
      mutateProduct(test.ctx, { action: "add_to_page", productId }),
    ).resolves.toMatchObject({ type: "commerce", user_id: context.userId });
    expect(test.rows.blocks).toHaveLength(1);
    expect(requireCreatorStorePaymentSetup).not.toHaveBeenCalled();
  });

  it.each(["create", "add_to_page"])("still requires payment setup for paid %s", async (action) => {
    const test = database([productRow({ pricing_type: "one_time", price_amount: 500 })]);
    await expect(
      mutateProduct(
        test.ctx,
        action === "create"
          ? {
              action,
              product: draft({ pricing_type: "one_time", price_amount: 500, currency: "usd" }),
              addToBento: false,
            }
          : { action, productId },
      ),
    ).rejects.toThrow(/Connect a payment provider/);
    expect(requireCreatorStorePaymentSetup).toHaveBeenCalledWith(context.userId);
    expect(test.rows.blocks).toHaveLength(0);
    expect(test.calls.some((c) => c.action === "insert")).toBe(false);
  });

  it("saves default currency only on the authenticated creator profile", async () => {
    const test = database();
    await expect(
      mutateProduct(test.ctx, {
        action: "set_default_currency",
        currency: "eur",
        userId: "foreign",
      }),
    ).resolves.toEqual({ currency: "eur" });
    expect(test.rows.profiles[0].commerce_default_currency).toBe("eur");
    expect(test.rows.profiles[1].commerce_default_currency).toBe("gbp");
    expect(test.calls.find((c) => c.action === "update").filters).toEqual([["id", context.userId]]);
    await expect(
      mutateProduct(test.ctx, { action: "set_default_currency", currency: "xxx" }),
    ).rejects.toThrow();
    expect(test.rows.profiles[0].commerce_default_currency).toBe("eur");
  });

  it("rejects a product partial update belonging to another creator before writes", async () => {
    const test = database([productRow({ creator_id: "foreign" })]);
    await expect(
      mutateProduct(test.ctx, { action: "update", id: productId, product: { title: "Stolen" } }),
    ).rejects.toThrow(/Product not found/);
    expect(test.calls.some((c) => c.action === "update")).toBe(false);
  });
});

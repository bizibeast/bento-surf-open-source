import type { ComponentType } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  commerceBuyerQuestions,
  commerceBuyerQuestionsVersion,
} from "@/lib/commerce-buyer-questions";
import { calculateCommerceCheckoutQuote } from "@/lib/commerce-growth";

const mocks = vi.hoisted(() => ({
  loaderData: undefined as unknown,
  checkout: vi.fn(),
  preview: vi.fn(),
  confirmation: vi.fn(),
  tools: new Map<
    string,
    {
      execute: (input?: Record<string, unknown>, options?: { signal?: AbortSignal }) => unknown;
      inputSchema?: { required?: string[] };
    }
  >(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    ...options,
    useLoaderData: () => mocks.loaderData,
    useSearch: () => ({}),
  }),
  notFound: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("@/lib/commerce.functions", () => ({
  createCommerceCheckout: mocks.checkout,
  getCommerceAccess: vi.fn(),
  getPublicCommerceProduct: vi.fn(),
  previewCommerceCheckout: mocks.preview,
  recordCommerceAffiliateClick: vi.fn(),
  submitCommerceLead: vi.fn(),
}));
vi.mock("@/lib/posthog", () => ({ captureProductEvent: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/webmcp", () => ({
  useWebMcpTools: (tools: Array<{ name: string; execute: () => unknown }>) => {
    for (const tool of tools) mocks.tools.set(tool.name, tool);
  },
  webMcpResult: (message: string, data: unknown) => ({ message, data }),
  requireWebMcpUserConfirmation: mocks.confirmation,
}));
import { Route } from "./$username_.products.$productSlug";

const requiredId = "7174f1ae-a2d9-49fc-8400-6396c19bd853";
const optionalId = "45812544-bafc-4ada-8eab-ffec2b50bcbc";
const privateSentinel = "private-buyer-answer-not-public";
function productData() {
  return {
    creator: { username: "studio", display_name: "Studio", theme: "light", accent_color: "blue" },
    chrome: {
      creator: {
        username: "studio",
        display_name: "Studio",
        theme: "dark",
        accent_color: "rose",
        primary_font: "Manrope",
        secondary_font: "Lora",
        pattern: "none",
      },
      pages: [],
      customDomain: null,
    },
    product: {
      id: "4e031f2e-dc56-4532-a1d8-31cbe0e6158b",
      creator_id: "e3ede060-82c4-4af5-9eae-1ccf1f8fa352",
      kind: "course",
      status: "published",
      slug: "studio-course",
      public_slug: "studio-course",
      title: "Build your studio",
      subtitle: "A practical course",
      description: "Learn to launch a studio.",
      cover_url: null,
      pricing_type: "one_time",
      price_amount: 1900,
      currency: "usd",
      billing_interval: null,
      cta_label: "Buy course",
      inventory_limit: null,
      sales_count: 0,
      private_internal_note: privateSentinel,
      settings: {
        private_customer_answers: privateSentinel,
        website: {
          brand: "Studio",
          accent: "#00ff00",
          background: "white",
          font: "sans",
          layout: "split",
          sections: [
            {
              id: "intake",
              title: "Before you start",
              body: "Tell us about your studio.",
              buyerQuestions: [
                {
                  id: requiredId,
                  question: "What will you launch?",
                  required: true,
                  privateSubmittedAnswer: privateSentinel,
                },
                { id: optionalId, question: "Anything else to share?", required: false },
              ],
            },
          ],
        },
      },
    },
    lessons: [],
    bundleProducts: [],
    orderBump: null,
    availabilityError: null,
    recordingAddonReady: false,
    testCheckout: false,
  };
}
const Page = (Route as unknown as { component: ComponentType }).component;
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const tree = () => (
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, rerenderPage: () => view.rerender(tree()) };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.tools.clear();
  window.sessionStorage.clear();
  mocks.loaderData = productData();
  // Keep this UI integration test inside the app: an invalid fake destination
  // is rejected by the route's real destination guard before any navigation.
  mocks.checkout.mockResolvedValue({ url: "javascript:fixture", test: true });
  mocks.preview.mockImplementation(async ({ data }: { data: { payWhatYouWantAmount?: number } }) =>
    calculateCommerceCheckoutQuote({ primaryAmount: data.payWhatYouWantAmount ?? 1900 }),
  );
});
afterEach(() => {
  document.querySelectorAll('link[id^="gf-"]').forEach((link) => link.remove());
});

describe("rendered public product purchase", () => {
  it.each(["paid_community", "membership"])(
    "shows the public %s identity with checkout and Link styling",
    (kind) => {
      const data = productData();
      Object.assign(data.product, {
        kind,
        cover_url: "https://cdn.example.com/community-cover.jpg",
        settings: { communityAvatarUrl: "https://cdn.example.com/community-avatar.jpg" },
      });
      mocks.loaderData = data;
      const { container } = mount();
      expect(
        screen.getByRole("img", { name: `${data.product.title} profile picture` }),
      ).toHaveAttribute("src", "https://cdn.example.com/community-avatar.jpg");
      expect(screen.getByRole("img", { name: `${data.product.title} cover` })).toHaveAttribute(
        "src",
        "https://cdn.example.com/community-cover.jpg",
      );
      expect(screen.getByRole("heading", { level: 1, name: data.product.title })).toBeVisible();
      expect(screen.getByRole("button", { name: "Buy course" })).toBeVisible();
      expect(container.querySelector("[data-product-website]")).toHaveAttribute(
        "data-theme",
        "dark",
      );
    },
  );
  it("inherits the creator's current dark Link palette and fonts instead of stale standalone website overrides", () => {
    const { container } = mount();
    const root = container.querySelector<HTMLElement>("[data-product-website]")!;
    expect(root).toHaveAttribute("data-theme", "dark");
    expect(root).toHaveClass("dark");
    expect(root.style.getPropertyValue("--background")).toBe(
      "color-mix(in oklab, #f43f5e 14%, #0b0b14)",
    );
    expect(root.style.getPropertyValue("--product-accent")).toBe("#f43f5e");
    expect(root.style.getPropertyValue("--font-sans")).toContain('"Manrope"');
    expect(root.style.getPropertyValue("--font-display")).toContain('"Lora"');
    expect(document.getElementById("gf-Manrope")).not.toBeNull();
    expect(document.getElementById("gf-Lora")).not.toBeNull();
    expect(root.getAttribute("style")).not.toContain("#00ff00");
    expect(screen.getByRole("heading", { name: "Build your studio" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy course" }).style.background).toBe(
      "var(--product-accent)",
    );
  });

  it("renders required and optional custom-section buyer questions for an ordinary course and blocks empty required answers", async () => {
    const user = userEvent.setup();
    mount();
    const required = screen.getByRole("textbox", { name: /What will you launch/ });
    const optional = screen.getByRole("textbox", { name: /Anything else to share/ });
    expect(required).toBeRequired();
    expect(optional).not.toBeRequired();
    expect(required).toHaveAttribute("name", `bq_${requiredId}`);
    expect(optional).toHaveAttribute("name", `bq_${optionalId}`);
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "buyer@example.com" },
    });
    await user.click(screen.getByRole("button", { name: "Buy course" }));
    expect(mocks.checkout).not.toHaveBeenCalled();
    expect(required).toBeInvalid();
  });

  it("passes stable question IDs, optional answers and the current question version to the canonical checkout mutation", async () => {
    const user = userEvent.setup();
    mount();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "buyer@example.com" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /What will you launch/ }), {
      target: { value: "A ceramics studio" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /Anything else to share/ }), {
      target: { value: "Starting in spring" },
    });
    await user.click(screen.getByRole("button", { name: "Buy course" }));
    const data = productData();
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith({
        data: expect.objectContaining({
          productId: data.product.id,
          email: "buyer@example.com",
          answers: {
            [`bq_${requiredId}`]: "A ceramics studio",
            [`bq_${optionalId}`]: "Starting in spring",
          },
          buyerQuestionsVersion: commerceBuyerQuestionsVersion(
            commerceBuyerQuestions(data.product.settings, "course"),
          ),
        }),
      }),
    );
  });

  it("exposes only public question definitions in WebMCP and never renders unknown private metadata or prior buyer answers", async () => {
    const { container } = mount();
    expect(container.innerHTML).not.toContain(privateSentinel);
    const tool = mocks.tools.get("bento_get_public_product")!;
    const result = await tool.execute();
    expect(JSON.stringify(result)).not.toContain(privateSentinel);
    expect(result).toMatchObject({
      data: {
        product: {
          buyerQuestions: [
            {
              answerKey: `bq_${requiredId}`,
              question: "What will you launch?",
              required: true,
              sectionTitle: "Before you start",
            },
            {
              answerKey: `bq_${optionalId}`,
              question: "Anything else to share?",
              required: false,
              sectionTitle: "Before you start",
            },
          ],
        },
      },
    });
  });

  it("clears the previous product's private answers when navigating to another product in the same mounted route", async () => {
    const user = userEvent.setup();
    const view = mount();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "first@example.com" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /What will you launch/ }), {
      target: { value: "First private answer" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /Anything else to share/ }), {
      target: { value: "First private optional answer" },
    });
    const next = productData();
    next.product.id = "78d7c5c2-e37b-4402-b24e-581dcd7071ee";
    next.product.title = "Second course";
    mocks.loaderData = next;
    view.rerenderPage();
    expect(screen.getByRole("heading", { name: "Second course" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: /What will you launch/ })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: /Anything else to share/ })).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "second@example.com" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /What will you launch/ }), {
      target: { value: "Second answer" },
    });
    await user.click(screen.getByRole("button", { name: "Buy course" }));
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith({
        data: expect.objectContaining({
          productId: next.product.id,
          answers: { [`bq_${requiredId}`]: "Second answer" },
        }),
      }),
    );
  });
});

describe("paid newsletter checkout consent", () => {
  function newsletterData() {
    const data = productData();
    Object.assign(data.product, {
      kind: "newsletter",
      title: "Studio Notes paid newsletter",
      cta_label: "Subscribe",
      pricing_type: "subscription",
      billing_interval: "month",
      settings: {
        newsletterPublicationId: "03bc37ad-a37e-4389-9f58-fc521f8239ca",
        website: { ...data.product.settings.website, sections: [] },
      },
    });
    return data;
  }

  it("explains purchased newsletter delivery separately from optional creator marketing and leaves the marketing opt-in off", async () => {
    mocks.loaderData = newsletterData();
    const user = userEvent.setup();
    mount();
    expect(
      screen.getByText(/Buying this subscription signs you up for this newsletter’s paid emails/),
    ).toBeVisible();
    expect(screen.getByText(/Existing unsubscribe preferences still apply/)).toBeVisible();
    const extraUpdates = screen.getByRole("checkbox", {
      name: /Also email me other updates and offers/,
    });
    expect(extraUpdates).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "reader@example.com" },
    });
    await user.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith({
        data: expect.objectContaining({ newsletterOptIn: false }),
      }),
    );
  });

  it("only requests additional creator updates when the newsletter buyer separately checks the optional box", async () => {
    mocks.loaderData = newsletterData();
    const user = userEvent.setup();
    mount();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "reader@example.com" },
    });
    await user.click(
      screen.getByRole("checkbox", { name: /Also email me other updates and offers/ }),
    );
    await user.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith({
        data: expect.objectContaining({ newsletterOptIn: true }),
      }),
    );
  });

  it("does not imply newsletter delivery or preselect marketing for ordinary purchases", () => {
    mount();
    expect(screen.queryByText(/Buying this subscription signs you up/)).toBeNull();
    expect(
      screen.getByRole("checkbox", { name: /Email me updates and offers from this creator/ }),
    ).not.toBeChecked();
  });
});

describe("pay what you want public checkout", () => {
  function pwywData(maximumAmount: number | null = 5000) {
    const data = productData();
    Object.assign(data.product, {
      settings: {
        payWhatYouWant: { minimumAmount: 1900, maximumAmount },
        website: { ...data.product.settings.website, sections: [] },
      },
    });
    return data;
  }
  function amountField() {
    return screen.getByRole("textbox", { name: "Your price (USD)" });
  }
  async function ready() {
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy course" })).toBeEnabled());
  }
  async function executeTool(name: string, input: Record<string, unknown>) {
    let result: unknown;
    await act(async () => {
      result = await mocks.tools
        .get(name)!
        .execute(input, { signal: new AbortController().signal });
    });
    return result;
  }

  it("defaults to the minimum, exposes public bounds, and sends the same exact cents to quote and checkout", async () => {
    mocks.loaderData = pwywData();
    mount();
    expect(amountField()).toHaveValue("19.00");
    expect(screen.getByText(/Minimum \$19 · Maximum \$50/)).toBeVisible();
    expect(screen.queryByLabelText("Discount code")).toBeNull();
    await ready();
    expect(await mocks.tools.get("bento_get_public_product")!.execute()).toMatchObject({
      data: { product: { payWhatYouWant: { minimumAmount: 1900, maximumAmount: 5000 } } },
    });
    fireEvent.change(amountField(), { target: { value: "19.99" } });
    await ready();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "buyer@example.com" },
    });
    await userEvent.setup().click(screen.getByRole("button", { name: "Buy course" }));
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith({
        data: expect.objectContaining({ payWhatYouWantAmount: 1999, discountCode: undefined }),
      }),
    );
    expect(mocks.preview).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ payWhatYouWantAmount: 1999 }),
    });
  });

  it.each(["", "18.99", "50.01", "0", "19.999", "1e3", "-20"])(
    "blocks invalid amount %j and lets the buyer re-enter a valid amount",
    async (value) => {
      mocks.loaderData = pwywData();
      mount();
      await ready();
      const previousCalls = mocks.preview.mock.calls.length;
      fireEvent.change(amountField(), { target: { value } });
      expect(screen.getByRole("button", { name: "Buy course" })).toBeDisabled();
      expect(amountField()).toHaveAttribute("aria-invalid", "true");
      expect(mocks.preview).toHaveBeenCalledTimes(previousCalls);
      fireEvent.submit(amountField().closest("form")!);
      expect(mocks.checkout).not.toHaveBeenCalled();
      fireEvent.change(amountField(), { target: { value: "20.01" } });
      await ready();
      expect(amountField()).toHaveValue("20.01");
      expect(mocks.preview).toHaveBeenLastCalledWith({
        data: expect.objectContaining({ payWhatYouWantAmount: 2001 }),
      });
    },
  );

  it("keeps checkout blocked while quoting and ignores an older response after a new amount is selected", async () => {
    mocks.loaderData = pwywData(null);
    mount();
    await ready();
    expect(screen.getByText(/Minimum \$19 · No maximum/)).toBeVisible();
    let finishOld!: (quote: ReturnType<typeof calculateCommerceCheckoutQuote>) => void;
    let finishNew!: (quote: ReturnType<typeof calculateCommerceCheckoutQuote>) => void;
    mocks.preview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    mocks.preview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishNew = resolve;
        }),
    );
    fireEvent.change(amountField(), { target: { value: "20" } });
    await waitFor(() => expect(finishOld).toBeTypeOf("function"));
    expect(screen.getByRole("button")).toBeDisabled();
    fireEvent.change(amountField(), { target: { value: "25" } });
    await waitFor(() => expect(finishNew).toBeTypeOf("function"));
    await act(async () => finishNew(calculateCommerceCheckoutQuote({ primaryAmount: 2500 })));
    await ready();
    await act(async () => finishOld(calculateCommerceCheckoutQuote({ primaryAmount: 2000 })));
    expect(screen.getByText("$25")).toBeVisible();
    expect(screen.queryByText("$20")).toBeNull();
    expect(amountField()).toHaveValue("25");
  });

  it("itemizes fixed extras outside the chosen primary price bounds", async () => {
    const data = pwywData(2000);
    Object.assign(data.product, {
      kind: "coaching_call",
      settings: { ...data.product.settings, recordingAddonEnabled: true, recordingAddonPrice: 700 },
    });
    Object.assign(data, {
      recordingAddonReady: true,
      orderBump: {
        bump_product_id: "036bff96-7072-4ea5-b048-d12ab4844b9f",
        headline: "Add the workbook",
        description: "An extra workbook",
        product: {
          id: "036bff96-7072-4ea5-b048-d12ab4844b9f",
          title: "Workbook",
          price_amount: 900,
          currency: "usd",
        },
      },
    });
    mocks.loaderData = data;
    mocks.preview.mockImplementation(async ({ data: input }) =>
      calculateCommerceCheckoutQuote({
        primaryAmount: input.payWhatYouWantAmount,
        recordingAddonAmount: input.recordingAddon ? 700 : 0,
        bumpAmount: input.bumpProductId ? 900 : 0,
        bumpProductId: input.bumpProductId,
      }),
    );
    mount();
    await ready();
    fireEvent.change(amountField(), { target: { value: "20" } });
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("checkbox", { name: /Add the workbook/ }));
    await ready();
    await user.click(screen.getByRole("checkbox", { name: /Add the Fathom recording/ }));
    await ready();
    expect(screen.getByText("Your chosen price")).toBeVisible();
    expect(screen.getByText("Workbook", { exact: true })).toBeVisible();
    expect(screen.getByText("Fathom recording", { exact: true })).toBeVisible();
    expect(screen.getByText("Total").parentElement).toHaveTextContent("$36");
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "buyer@example.com" },
    });
    await user.click(screen.getByRole("button", { name: "Buy course" }));
    await waitFor(() =>
      expect(mocks.checkout).toHaveBeenCalledWith({
        data: expect.objectContaining({
          payWhatYouWantAmount: 2000,
          bumpProductId: "036bff96-7072-4ea5-b048-d12ab4844b9f",
          recordingAddon: true,
        }),
      }),
    );
  });

  it("does not enable checkout after a failed quote until the buyer requotes a valid amount", async () => {
    mocks.loaderData = pwywData();
    mount();
    await ready();
    mocks.preview.mockRejectedValueOnce(new Error("Provider minimum is higher"));
    fireEvent.change(amountField(), { target: { value: "20" } });
    await waitFor(() =>
      expect(screen.getByText(/Enter a valid amount to update your total/)).toBeVisible(),
    );
    expect(screen.getByRole("button", { name: "Buy course" })).toBeDisabled();
    fireEvent.change(amountField(), { target: { value: "20.50" } });
    await ready();
    expect(mocks.preview).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ payWhatYouWantAmount: 2050 }),
    });
  });

  it.each([undefined, 1899, 5001, 0, 2000.5, "2000"])(
    "rejects omitted or invalid WebMCP chosen amount %j before quoting or starting checkout",
    async (amount) => {
      mocks.loaderData = pwywData();
      mount();
      await ready();
      const input = { email: "buyer@example.com", payWhatYouWantAmount: amount };
      const previousCalls = mocks.preview.mock.calls.length;
      await expect(executeTool("bento_prepare_checkout", input)).rejects.toThrow();
      await expect(executeTool("bento_start_checkout", input)).rejects.toThrow();
      expect(mocks.preview).toHaveBeenCalledTimes(previousCalls);
      expect(mocks.checkout).not.toHaveBeenCalled();
      expect(mocks.confirmation).not.toHaveBeenCalled();
    },
  );

  it("requires the WebMCP start amount to match the current prepared UI amount and rechecks after confirmation", async () => {
    mocks.loaderData = pwywData();
    mount();
    await ready();
    const input = { email: "buyer@example.com", payWhatYouWantAmount: 2200 };
    expect(mocks.tools.get("bento_prepare_checkout")!.inputSchema?.required).toContain(
      "payWhatYouWantAmount",
    );
    await expect(executeTool("bento_start_checkout", input)).rejects.toThrow(/Prepare the current/);
    await executeTool("bento_prepare_checkout", input);
    expect(amountField()).toHaveValue("22.00");
    await ready();
    await expect(
      executeTool("bento_start_checkout", { ...input, payWhatYouWantAmount: 2300 }),
    ).rejects.toThrow(/Prepare the current/);
    let approve!: () => void;
    mocks.confirmation.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          approve = resolve;
        }),
    );
    const starting = mocks.tools.get("bento_start_checkout")!.execute(input, {});
    const rejection = expect(starting).rejects.toThrow(/Prepare the current/);
    fireEvent.change(amountField(), { target: { value: "24" } });
    await ready();
    await act(async () => {
      approve();
      await rejection;
    });
    expect(mocks.checkout).not.toHaveBeenCalled();
    await expect(
      executeTool("bento_start_checkout", { ...input, payWhatYouWantAmount: 2400 }),
    ).rejects.toThrow(/invalid destination/);
    expect(mocks.checkout).toHaveBeenCalledWith({
      data: expect.objectContaining({ payWhatYouWantAmount: 2400 }),
    });
  });

  it("rejects WebMCP coupons for PWYW and custom amounts for fixed, free, and subscription offers", async () => {
    mocks.loaderData = pwywData();
    const view = mount();
    await ready();
    for (const tool of ["bento_prepare_checkout", "bento_start_checkout"]) {
      await expect(
        executeTool(tool, {
          email: "buyer@example.com",
          payWhatYouWantAmount: 2000,
          discountCode: "FREE",
        }),
      ).rejects.toThrow(/Discount codes/);
    }
    view.unmount();
    for (const pricing_type of ["one_time", "free", "subscription"]) {
      const data = productData();
      data.product.pricing_type = pricing_type;
      mocks.loaderData = data;
      const fixed = mount();
      await expect(
        executeTool("bento_start_checkout", {
          email: "buyer@example.com",
          payWhatYouWantAmount: 2000,
        }),
      ).rejects.toThrow(/does not accept/);
      fixed.unmount();
    }
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("fails closed when stored PWYW pricing is malformed or disagrees with the catalog price", () => {
    const data = pwywData();
    data.product.price_amount = 1800;
    mocks.loaderData = data;
    mount();
    expect(screen.getByRole("button", { name: "Buy course" })).toBeDisabled();
    expect(screen.getByText(/This offer's pricing is unavailable/)).toBeVisible();
    expect(mocks.preview).not.toHaveBeenCalled();
    fireEvent.submit(amountField().closest("form")!);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });
});

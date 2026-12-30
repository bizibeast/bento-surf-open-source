import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
vi.mock("./plan.server", () => ({ requirePlanEntitlement: vi.fn() }));
vi.mock("./creative-studio.server", () => ({ ownedCreativeAsset: vi.fn() }));
vi.mock("./provider-budget.server", () => ({
  reserveAiProviderUsage: vi.fn(),
  settleProviderUsage: vi.fn(),
}));
import {
  runCreativeClaude,
  validateCreativeFrame,
  generateCreativeDocument,
} from "./creative-claude.server";
import { requirePlanEntitlement } from "./plan.server";
import { creativeTemplate } from "./creative-studio";
import { reserveAiProviderUsage } from "./provider-budget.server";
const workspace = "89e584ed-4ac4-4ee6-8af9-37ae8e8a505b";
const schema = z.object({ title: z.string().max(40) }).strict();
const input = {
  instruction: "Write a title",
  context: { brief: "A calm morning" },
  images: [],
  schema,
};
const reply = (value: unknown) =>
  new Response(
    JSON.stringify({
      content: [{ type: "tool_use", name: "prepare_creative_artifact", input: value }],
      usage: { input_tokens: 100, output_tokens: 40 },
      stop_reason: "tool_use",
    }),
  );
const deps = () => ({
  key: "test-key",
  reserve: vi.fn().mockResolvedValue({ id: "reservation", units: 100000 }),
  settle: vi.fn().mockResolvedValue(undefined),
  fetcher: vi.fn().mockResolvedValue(reply({ title: "A calm morning" })),
});
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("budgeted hosted Claude", () => {
  it("reserves workspace cost before one request and validates the structured reply", async () => {
    const d = deps();
    expect(await runCreativeClaude(input, workspace, d)).toEqual({ title: "A calm morning" });
    expect(d.reserve).toHaveBeenCalledWith(expect.any(Number), {
      provider: "kie",
      model: "claude-sonnet-4-6",
      workspaceId: workspace,
    });
    expect(d.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      d.fetcher.mock.invocationCallOrder[0],
    );
    const [url, init] = d.fetcher.mock.calls[0];
    expect(url).toBe("https://api.kie.ai/claude/v1/messages");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ max_tokens: 4096, stream: false, thinkingFlag: false });
    expect(d.fetcher).toHaveBeenCalledOnce();
    expect(d.settle).toHaveBeenCalledWith({ id: "reservation", units: 100000 }, 900);
  });
  it("uses API Mart's native messages protocol and its undiscounted price ceiling", async () => {
    const d = { ...deps(), provider: "apimart" as const };
    await runCreativeClaude(input, workspace, d);
    expect(d.reserve).toHaveBeenCalledWith(expect.any(Number), {
      provider: "apimart",
      model: "claude-sonnet-4-6",
      workspaceId: workspace,
    });
    expect(d.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      d.fetcher.mock.invocationCallOrder[0],
    );
    const [url, init] = d.fetcher.mock.calls[0];
    expect(url).toBe("https://api.apimart.ai/v1/messages");
    expect(init.headers).toMatchObject({
      "x-api-key": "test-key",
      "anthropic-version": "2025-10-01",
    });
    const body = JSON.parse(init.body);
    expect(body.thinking).toEqual({ type: "disabled" });
    expect(body).not.toHaveProperty("thinkingFlag");
    expect(d.settle).toHaveBeenCalledWith({ id: "reservation", units: 100000 }, 1069);
  });
  it("selects the configured API Mart transport without falling back to Kie on failure", async () => {
    vi.stubEnv("APIMART_API_KEY", "apimart-test");
    vi.stubEnv("KIE_API_KEY", "kie-test");
    const d = deps();
    d.fetcher.mockResolvedValue(new Response("unavailable", { status: 503 }));
    await expect(runCreativeClaude(input, workspace, { ...d, key: undefined })).rejects.toThrow(
      "(503)",
    );
    expect(d.fetcher).toHaveBeenCalledOnce();
    expect(d.fetcher.mock.calls[0][0]).toBe("https://api.apimart.ai/v1/messages");
    expect(d.settle).not.toHaveBeenCalled();
  });
  it("does not make a billable call when the atomic reservation is denied", async () => {
    const d = deps();
    d.reserve.mockRejectedValue(new Error("Budget exhausted"));
    await expect(runCreativeClaude(input, workspace, d)).rejects.toThrow("Budget exhausted");
    expect(d.fetcher).not.toHaveBeenCalled();
  });
  it("never retries a provider failure or releases an uncertain reservation", async () => {
    const d = deps();
    d.fetcher.mockResolvedValue(new Response("upstream failed", { status: 503 }));
    await expect(runCreativeClaude(input, workspace, d)).rejects.toThrow("(503)");
    expect(d.fetcher).toHaveBeenCalledOnce();
    expect(d.settle).not.toHaveBeenCalled();
  });
  it("rejects malformed, truncated and unstructured replies", async () => {
    for (const value of [
      {
        content: [
          {
            type: "tool_use",
            name: "prepare_creative_artifact",
            input: { title: "ok", command: "bad" },
          },
        ],
      },
      { content: [{ type: "text", text: "done" }] },
      {
        content: [{ type: "tool_use", name: "prepare_creative_artifact", input: { title: "ok" } }],
        stop_reason: "max_tokens",
      },
    ]) {
      const d = deps();
      d.fetcher.mockResolvedValue(new Response(JSON.stringify(value)));
      await expect(runCreativeClaude(input, workspace, d)).rejects.toThrow();
    }
  });
  it("rejects oversized context before reserving", async () => {
    const d = deps();
    await expect(
      runCreativeClaude({ ...input, context: "x".repeat(60001) }, workspace, d),
    ).rejects.toThrow("Shorten");
    expect(d.reserve).not.toHaveBeenCalled();
  });
  it("checks image pixels instead of trusting compressed byte count", async () => {
    const jpeg = (width: number, height: number) => ({
      mimeType: "image/jpeg" as const,
      base64: btoa(
        String.fromCharCode(
          255,
          216,
          255,
          192,
          0,
          11,
          8,
          height >> 8,
          height & 255,
          width >> 8,
          width & 255,
          1,
          1,
          0,
          0,
          255,
          217,
        ),
      ),
    });
    expect(() => validateCreativeFrame(jpeg(640, 360))).not.toThrow();
    const d = deps();
    await expect(
      runCreativeClaude({ ...input, images: [jpeg(16000, 16000)] }, workspace, d),
    ).rejects.toThrow("768");
    expect(d.reserve).not.toHaveBeenCalled();
    expect(() =>
      validateCreativeFrame({ mimeType: "image/jpeg", base64: btoa("<svg/>") }),
    ).toThrow();
  });
  it("enforces the hosted plan before inspecting or generating any media", async () => {
    vi.mocked(requirePlanEntitlement).mockRejectedValueOnce(new Error("Creator Plus required"));
    await expect(
      generateCreativeDocument(workspace, {
        brief: "edit",
        document: creativeTemplate("video-story"),
        frames: [],
      }),
    ).rejects.toThrow("Creator Plus required");
  });
  it("uses an object tool schema and preserves the source transcript without requiring an echo", async () => {
    const document = creativeTemplate("video-story");
    if (document.kind !== "video") throw new Error("Expected video template");
    document.sourceKey = `users/${workspace}/video/source.mp4`;
    document.sourceDuration = 10;
    document.transcript = "A source transcript. ".repeat(700);
    vi.stubEnv("KIE_API_KEY", "test-key");
    vi.mocked(reserveAiProviderUsage).mockResolvedValue({ id: "reservation", units: 200000 });
    const fetcher = vi.fn().mockResolvedValue(reply({ document: { ...document, transcript: "" } }));
    vi.stubGlobal("fetch", fetcher);
    const result = await generateCreativeDocument(workspace, {
      brief: "Keep the opening story",
      document,
      frames: [],
    });
    expect(result).toEqual(document);
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.tools[0].input_schema).toMatchObject({
      type: "object",
      required: ["document"],
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any -- Capture both MCP registration boundaries. */
import { expect, it, vi } from "vitest";
import { createBentoAppTools, defaultBentoMcpOperations } from "./mcp.server";
import { chatGptOperations, registerChatGptTools } from "./mcp.chatgpt.server";

const OWNER = "00000000-0000-4000-8000-000000000001";
const CONNECTION = "00000000-0000-4000-8000-000000000002";
const photos = Array.from({ length: 35 }, (_, index) => ({
  key: `users/${OWNER}/image/${index}.jpg`,
  url: `https://app.bento.surf/cdn/users/${OWNER}/image/${index}.jpg`,
  name: `${index}.jpg`,
  mimeType: "image/jpeg",
  size: 100,
}));

it("retains all 35 images through the standard and ChatGPT posting tools", async () => {
  const save = vi.fn(async (_owner, input) => ({ id: "saved", media: input.media }));
  const operations = {
    ...defaultBentoMcpOperations,
    resolveMcpWorkspaceId: async () => OWNER,
    saveSocialPostForUser: save,
  };
  const appTools = createBentoAppTools(
    { userId: OWNER, accessToken: "test", supabase: {} as any },
    "https://app.test.bento.surf",
    operations,
  );
  const entries: { name: string; schema: any; execute: (input: any) => Promise<any> }[] = [
    "draft_social_post",
    "create_social_post",
  ].map((name) => ({
    name,
    schema: appTools.get(name)!.inputSchema,
    execute: appTools.get(name)!.execute,
  }));
  registerChatGptTools(
    {
      registerTool(name: string, config: any, execute: any) {
        if (["draft_social_post", "schedule_social_post", "update_social_post"].includes(name))
          entries.push({ name, schema: config.inputSchema, execute });
      },
    } as any,
    { token: "test", clientId: "test", scopes: [], extra: { userId: OWNER } },
    "https://app.test.bento.surf",
    chatGptOperations(operations),
    () => ({ userId: OWNER }) as any,
  );
  expect(entries).toHaveLength(5);
  for (const entry of entries) {
    const input = {
      id: CONNECTION,
      body: "Full carousel",
      connectionIds: [CONNECTION],
      media: photos,
      mode: "draft",
      scheduledAt: "2030-01-01T00:00:00Z",
    };
    const parsed = entry.schema.parse(input);
    await entry.execute(parsed);
    expect(save.mock.calls.at(-1)![1].media, entry.name).toEqual(photos);
    expect(
      entry.schema.safeParse({ ...input, media: [...photos, photos[0]] }).success,
      entry.name,
    ).toBe(false);
  }
  expect(save).toHaveBeenCalledTimes(5);
});

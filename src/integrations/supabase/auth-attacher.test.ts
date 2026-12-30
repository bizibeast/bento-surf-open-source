import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ client: (handler: unknown) => handler }),
}));
vi.mock("./client", () => ({ supabase: { auth: { getSession: mocks.getSession } } }));
import { attachSupabaseAuth } from "./auth-attacher";
import { clearBrowserWorkspace, rememberBrowserWorkspace } from "@/lib/browser-workspace-selection";

beforeEach(() => {
  clearBrowserWorkspace();
  mocks.getSession.mockResolvedValue({
    data: { session: { access_token: "token", user: { id: "login" } } },
  });
});
async function attachedHeaders() {
  const next = vi.fn(async (value: unknown) => value);
  await (attachSupabaseAuth as unknown as (input: { next: typeof next }) => Promise<unknown>)({
    next,
  });
  return next.mock.calls[0][0];
}
it("attaches the displayed workspace to requests", async () => {
  rememberBrowserWorkspace("login", "original-workspace");
  expect(await attachedHeaders()).toEqual({
    headers: { Authorization: "Bearer token", "x-bento-workspace-id": "original-workspace" },
  });
});
it("does not carry a previous login's workspace into a new session", async () => {
  rememberBrowserWorkspace("another-login", "foreign-workspace");
  expect(await attachedHeaders()).toEqual({ headers: { Authorization: "Bearer token" } });
});

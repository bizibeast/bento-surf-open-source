import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommunityEmailGate } from "./CommunityEmailGate";
import {
  requestCommunityEmailCode,
  verifyCommunityEmailCode,
} from "@/lib/community-auth.functions";

vi.mock("@/lib/community-auth.functions", () => ({
  requestCommunityEmailCode: vi.fn(),
  verifyCommunityEmailCode: vi.fn(),
}));
const mcp = vi.hoisted(() => ({ tools: vi.fn(), confirm: vi.fn() }));
vi.mock("@/lib/webmcp", () => ({
  useWebMcpTools: mcp.tools,
  requireWebMcpUserConfirmation: mcp.confirm,
  webMcpResult: (text: string, value: unknown) => ({ text, value }),
}));
const tool = (name: string) =>
  mcp.tools.mock.calls.at(-1)![0].find((item: { name: string }) => item.name === name);
const run = (name: string, input: Record<string, unknown>) =>
  tool(name).execute(input, { signal: new AbortController().signal });
afterEach(cleanup);
const token = "private-link-without-email-verification";
beforeEach(() => {
  vi.clearAllMocks();
  mcp.confirm.mockResolvedValue(undefined);
  vi.mocked(requestCommunityEmailCode)
    .mockReset()
    .mockResolvedValue({ ok: true, challengeId: "challenge" });
  vi.mocked(verifyCommunityEmailCode).mockReset().mockResolvedValue({ ok: true });
});

async function requestCode() {
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "member@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send code" }));
  await screen.findByLabelText("Verification code");
}

it("shows only an email gate until a matching member verifies", async () => {
  const verified = vi.fn();
  render(<CommunityEmailGate token={token} onVerified={verified} />);
  expect(screen.getByRole("heading", { name: "Verify your email" })).toBeVisible();
  expect(screen.queryByText(/Member feed|Private welcome|buyer@example/i)).not.toBeInTheDocument();
  await requestCode();
  expect(requestCommunityEmailCode).toHaveBeenCalledWith({
    data: { token, email: "member@example.test" },
  });
  expect(screen.getByText(/If this email matches an active membership/i)).toBeVisible();
  expect(screen.getByRole("button", { name: "Send another code" })).toBeDisabled();
  expect(verified).not.toHaveBeenCalled();
});

it("opens the member view only after successful code verification", async () => {
  const verified = vi.fn();
  render(<CommunityEmailGate token={token} onVerified={verified} />);
  await requestCode();
  fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
  await waitFor(() => expect(verified).toHaveBeenCalledOnce());
  expect(verifyCommunityEmailCode).toHaveBeenCalledWith({
    data: { token, email: "member@example.test", challengeId: "challenge", code: "123456" },
  });
});

it("keeps failed or expired codes outside the private space", async () => {
  vi.mocked(verifyCommunityEmailCode).mockResolvedValue({ ok: false });
  const verified = vi.fn();
  render(<CommunityEmailGate token={token} onVerified={verified} />);
  await requestCode();
  fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "654321" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify email" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/incorrect or expired/i);
  expect(verified).not.toHaveBeenCalled();
});

it("lets a visitor correct their email without retaining the previous challenge", async () => {
  render(<CommunityEmailGate token={token} onVerified={vi.fn()} />);
  await requestCode();
  fireEvent.click(screen.getByRole("button", { name: "Use another email" }));
  expect(screen.queryByLabelText("Verification code")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Email address")).toBeEnabled();
});

it("exposes only OTP tools and requests a code through the same generic UI flow with recipient approval and cooldown", async () => {
  render(<CommunityEmailGate token={token} onVerified={vi.fn()} />);
  expect(mcp.tools.mock.calls.at(-1)![0].map((item: { name: string }) => item.name)).toEqual([
    "bento_request_customer_community_email_code",
    "bento_verify_customer_community_email_code",
  ]);
  const result = await act(() =>
    run("bento_request_customer_community_email_code", { email: "member@example.test" }),
  );
  expect(mcp.confirm).toHaveBeenCalledWith("Send community email verification code", {
    email: "member@example.test",
  });
  expect(screen.getByLabelText("Email address")).toHaveValue("member@example.test");
  expect(screen.getByText(/If this email matches an active membership/i)).toBeVisible();
  expect(result.value).toEqual({ requested: true, cooldownSeconds: 60 });
  expect(JSON.stringify(result)).not.toMatch(/member@example|challenge|private-link/);
  await expect(
    run("bento_request_customer_community_email_code", { email: "member@example.test" }),
  ).rejects.toThrow(/minute|60|wait/i);
  expect(requestCommunityEmailCode).toHaveBeenCalledOnce();
});

it("verifies with private code input, awaits the visible transition, and never returns OTP or challenge data", async () => {
  const verified = vi.fn().mockResolvedValue(undefined);
  render(<CommunityEmailGate token={token} onVerified={verified} />);
  await requestCode();
  const result = await act(() =>
    run("bento_verify_customer_community_email_code", {
      email: "member@example.test",
      code: "123456",
    }),
  );
  expect(verifyCommunityEmailCode).toHaveBeenCalledWith({
    data: { token, email: "member@example.test", challengeId: "challenge", code: "123456" },
  });
  expect(verified).toHaveBeenCalledOnce();
  expect(result.value).toEqual({ verified: true });
  expect(JSON.stringify(result)).not.toMatch(/123456|member@example|challenge|private-link/);
});

it("shows the same failed-code error and blocks verification for another email", async () => {
  vi.mocked(verifyCommunityEmailCode).mockResolvedValue({ ok: false });
  const verified = vi.fn();
  render(<CommunityEmailGate token={token} onVerified={verified} />);
  await requestCode();
  await expect(
    run("bento_verify_customer_community_email_code", {
      email: "other@example.test",
      code: "123456",
    }),
  ).rejects.toThrow(/email/i);
  const result = await act(() =>
    run("bento_verify_customer_community_email_code", {
      email: "member@example.test",
      code: "654321",
    }),
  );
  expect(result.value).toEqual({ verified: false });
  expect(screen.getByRole("alert")).toHaveTextContent(/incorrect or expired/i);
  expect(verified).not.toHaveBeenCalled();
});

it("does not send or verify canceled or unmounted OTP tool requests", async () => {
  const verified = vi.fn();
  const view = render(<CommunityEmailGate token={token} onVerified={verified} />);
  const requestTool = tool("bento_request_customer_community_email_code");
  const controller = new AbortController();
  controller.abort();
  await expect(
    requestTool.execute({ email: "member@example.test" }, { signal: controller.signal }),
  ).rejects.toThrow();
  expect(mcp.confirm).not.toHaveBeenCalled();
  view.unmount();
  await expect(
    requestTool.execute({ email: "member@example.test" }, { signal: new AbortController().signal }),
  ).rejects.toThrow();
  expect(requestCommunityEmailCode).not.toHaveBeenCalled();
});

it("shares request errors with the visible UI while keeping error outputs free of server secrets", async () => {
  vi.mocked(requestCommunityEmailCode).mockRejectedValue(new Error("Temporary mail failure"));
  render(<CommunityEmailGate token={token} onVerified={vi.fn()} />);
  await act(async () => {
    await expect(
      run("bento_request_customer_community_email_code", { email: "member@example.test" }),
    ).rejects.toThrow("Check the visible error");
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Temporary mail failure");
  expect(screen.queryByLabelText("Verification code")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send code" })).toBeEnabled();
});

it("allows resend only after the same UI cooldown has elapsed", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
  render(<CommunityEmailGate token={token} onVerified={vi.fn()} />);
  await act(() =>
    run("bento_request_customer_community_email_code", { email: "member@example.test" }),
  );
  clock.mockReturnValue(1_800_000_060_001);
  await act(() =>
    run("bento_request_customer_community_email_code", { email: "member@example.test" }),
  );
  expect(requestCommunityEmailCode).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Send another code" })).toBeDisabled();
  clock.mockRestore();
});

it("does not reopen a verified portal after in-flight verification is aborted", async () => {
  let finish!: (value: { ok: boolean }) => void;
  vi.mocked(verifyCommunityEmailCode).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const verified = vi.fn();
  render(<CommunityEmailGate token={token} onVerified={verified} />);
  await requestCode();
  const controller = new AbortController();
  const pending = tool("bento_verify_customer_community_email_code")
    .execute({ email: "member@example.test", code: "123456" }, { signal: controller.signal })
    .catch((cause: unknown) => cause);
  await waitFor(() => expect(verifyCommunityEmailCode).toHaveBeenCalledOnce());
  controller.abort();
  finish({ ok: true });
  await act(async () => expect(await pending).toMatchObject({ name: "AbortError" }));
  expect(verified).not.toHaveBeenCalled();
});

it("invalidates a pending request approval when the verification view changes", async () => {
  let approve!: () => void;
  mcp.confirm.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        approve = resolve;
      }),
  );
  const view = render(<CommunityEmailGate token={token} onVerified={vi.fn()} />);
  const pending = run("bento_request_customer_community_email_code", {
    email: "member@example.test",
  });
  view.rerender(<CommunityEmailGate token="another-private-link" onVerified={vi.fn()} />);
  approve();
  await expect(pending).rejects.toThrow(/changed/);
  expect(requestCommunityEmailCode).not.toHaveBeenCalled();
});

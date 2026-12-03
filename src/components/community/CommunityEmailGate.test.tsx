import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CommunityEmailGate } from "./CommunityEmailGate";
import {
  requestCommunityEmailCode,
  verifyCommunityEmailCode,
} from "@/lib/community-auth.functions";

vi.mock("@/lib/community-auth.functions", () => ({
  requestCommunityEmailCode: vi.fn(),
  verifyCommunityEmailCode: vi.fn(),
}));
const token = "private-link-without-email-verification";
beforeEach(() => {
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

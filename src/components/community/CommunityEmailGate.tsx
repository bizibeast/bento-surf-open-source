import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { requireWebMcpUserConfirmation, useWebMcpTools, webMcpResult } from "@/lib/webmcp";
import { LoaderCircle, MailCheck, ShieldCheck } from "lucide-react";
import {
  requestCommunityEmailCode,
  verifyCommunityEmailCode,
} from "@/lib/community-auth.functions";

export function CommunityEmailGate({
  token,
  onVerified,
}: {
  token: string;
  onVerified: () => void | Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!challengeId) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [challengeId]);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  useEffect(() => {
    generationRef.current += 1;
    setEmail("");
    setCode("");
    setChallengeId(null);
    setError(null);
    setResendAt(0);
  }, [token]);
  const scopeRef = useRef({ token, email, challengeId });
  scopeRef.current = { token, email, challengeId };
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const assertActive = (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    if (!mountedRef.current || scopeRef.current.token !== token)
      throw new Error("The verification view changed. Try again.");
  };
  const validateEmail = (value: unknown) => {
    const address = typeof value === "string" ? value.trim() : "";
    if (!address || address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))
      throw new Error("Enter a valid email address.");
    return address;
  };
  const send = async (address = email.trim(), signal?: AbortSignal) => {
    assertActive(signal);
    if (busyRef.current) throw new Error("Verification is already in progress.");
    if (challengeId && Date.now() < resendAt)
      throw new Error("Wait 60 seconds before requesting another code.");
    if (challengeId && address !== email.trim())
      throw new Error("Use another email before requesting a code for a different address.");
    busyRef.current = true;
    flushSync(() => {
      setBusy(true);
      setError(null);
      setEmail(address);
    });
    try {
      const response = await requestCommunityEmailCode({ data: { token, email: address } });
      assertActive(signal);
      flushSync(() => {
        setChallengeId(response.challengeId);
        setCode("");
        setNow(Date.now());
        setResendAt(Date.now() + 60_000);
      });
      return true;
    } catch (cause) {
      assertActive(signal);
      flushSync(() =>
        setError(
          cause instanceof Error ? cause.message : "The code could not be requested. Try again.",
        ),
      );
      if (signal)
        throw new Error("The code could not be requested. Check the visible error and try again.");
      return false;
    } finally {
      busyRef.current = false;
      if (mountedRef.current) flushSync(() => setBusy(false));
    }
  };
  const verify = async (address = email.trim(), nextCode = code, signal?: AbortSignal) => {
    assertActive(signal);
    if (!challengeId || address !== email.trim())
      throw new Error("Request a code for this email first.");
    if (!/^\d{6}$/.test(nextCode)) throw new Error("Enter the six-digit verification code.");
    if (busyRef.current) throw new Error("Verification is already in progress.");
    const activeChallenge = challengeId;
    busyRef.current = true;
    flushSync(() => {
      setBusy(true);
      setError(null);
      setCode(nextCode);
    });
    try {
      const result = await verifyCommunityEmailCode({
        data: { token, email: address, challengeId: activeChallenge, code: nextCode },
      });
      assertActive(signal);
      if (
        scopeRef.current.challengeId !== activeChallenge ||
        scopeRef.current.email.trim() !== address
      )
        throw new Error("The verification view changed. Try again.");
      if (!result.ok) {
        flushSync(() =>
          setError("That code is incorrect or expired. Check your email or request another code."),
        );
        return false;
      }
      await onVerified();
      signal?.throwIfAborted();
      return true;
    } catch (cause) {
      assertActive(signal);
      flushSync(() =>
        setError(
          cause instanceof Error
            ? cause.message
            : "Verification could not be completed. Try again.",
        ),
      );
      if (signal)
        throw new Error(
          "Verification could not be completed. Check the visible error and try again.",
        );
      return false;
    } finally {
      busyRef.current = false;
      if (mountedRef.current) flushSync(() => setBusy(false));
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    if (!challengeId) await send();
    else if (/^\d{6}$/.test(code)) await verify();
  };
  useWebMcpTools([
    {
      name: "bento_request_customer_community_email_code",
      title: "Request a community email verification code",
      description:
        "Sends a verification code to the supplied membership email after recipient approval. The same generic response is shown for every address. Wait 60 seconds before resending; verification is still required.",
      inputSchema: {
        type: "object",
        properties: { email: { type: "string", format: "email", maxLength: 254 } },
        required: ["email"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: false },
      execute: async (input, { signal }) => {
        assertActive(signal);
        const address = validateEmail(input.email);
        if (challengeId && Date.now() < resendAt)
          throw new Error("Wait 60 seconds before requesting another code.");
        const generation = generationRef.current;
        const activeEmail = scopeRef.current.email;
        const activeChallenge = scopeRef.current.challengeId;
        await requireWebMcpUserConfirmation("Send community email verification code", {
          email: address,
        });
        assertActive(signal);
        if (
          generationRef.current !== generation ||
          scopeRef.current.email !== activeEmail ||
          scopeRef.current.challengeId !== activeChallenge
        )
          throw new Error("The verification view changed. Try again.");
        await send(address, signal);
        return webMcpResult(
          "If this email matches an active membership, a code will arrive shortly. Codes expire in ten minutes.",
          { requested: true, cooldownSeconds: 60 },
        );
      },
    },
    {
      name: "bento_verify_customer_community_email_code",
      title: "Verify a community email code",
      description:
        "Verifies the six-digit code for the email currently awaiting verification, then opens the member view on success. The code is secret input and is never included in the result.",
      inputSchema: {
        type: "object",
        properties: {
          email: { type: "string", format: "email", maxLength: 254 },
          code: {
            type: "string",
            pattern: "^[0-9]{6}$",
            description: "Secret one-time verification code. Never repeat it in output.",
            writeOnly: true,
          },
        },
        required: ["email", "code"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: false },
      execute: async (input, { signal }) => {
        assertActive(signal);
        const address = validateEmail(input.email);
        const verified = await verify(
          address,
          typeof input.code === "string" ? input.code : "",
          signal,
        );
        return webMcpResult(
          verified
            ? "Verified the email and opened the member view."
            : "That code is incorrect or expired. Check your email or request another code.",
          { verified },
        );
      },
    },
  ]);
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12 text-foreground">
      <section className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <span className="mb-5 inline-flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <ShieldCheck className="size-6" />
        </span>
        <h1 className="font-display text-3xl">Verify your email</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          This community is for members. Enter the email you used to join to get a verification
          code.
        </p>
        <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
          <label className="block text-sm font-medium">
            Email address
            <input
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              disabled={busy || Boolean(challengeId)}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-70"
            />
          </label>
          {challengeId && (
            <>
              <p className="text-sm leading-6 text-muted-foreground">
                If this email matches an active membership, a code will arrive shortly. Codes expire
                in ten minutes.
              </p>
              <label className="block text-sm font-medium">
                Verification code
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  required
                  maxLength={6}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                  disabled={busy}
                  className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-3 text-center text-xl tracking-[0.3em] outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || (Boolean(challengeId) && !/^\d{6}$/.test(code))}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <MailCheck className="size-4" />
            )}
            {challengeId ? "Verify email" : "Send code"}
          </button>
          {challengeId && (
            <div className="flex flex-wrap justify-between gap-3 text-xs">
              <button
                type="button"
                disabled={busy || now < resendAt}
                onClick={() => void send()}
                className="text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50"
              >
                Send another code
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  generationRef.current += 1;
                  setChallengeId(null);
                  setCode("");
                  setError(null);
                }}
                className="text-muted-foreground underline-offset-4 hover:underline"
              >
                Use another email
              </button>
            </div>
          )}
        </form>
      </section>
    </main>
  );
}

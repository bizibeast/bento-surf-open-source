import { useEffect, useState, type FormEvent } from "react";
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
  const send = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await requestCommunityEmailCode({ data: { token, email: email.trim() } });
      setChallengeId(response.challengeId);
      setCode("");
      setNow(Date.now());
      setResendAt(Date.now() + 60_000);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The code could not be requested. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!challengeId) {
      await send();
      return;
    }
    if (busy || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError(null);
    try {
      const result = await verifyCommunityEmailCode({
        data: { token, email: email.trim(), challengeId, code },
      });
      if (!result.ok) {
        setError("That code is incorrect or expired. Check your email or request another code.");
        return;
      }
      await onVerified();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Verification could not be completed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };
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

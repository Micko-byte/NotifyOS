"use client";

import { useEffect, useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";

const MESSAGES: Record<string, string> = {
  invalid: "That email or password is not correct.",
  mfa_invalid: "That authenticator code is not correct.",
  rate_limited: "Too many attempts. Wait 15 minutes and try again.",
  not_configured: "Sign-in is unavailable because the server is missing ENCRYPTION_KEY. Contact an administrator.",
  NotInvited: "This Google account has not been invited to Notify OS.",
  AccessDenied: "This account has not been invited to Notify OS.",
};

export function LoginForm({ googleEnabled, initialError, justSetUp }: { googleEnabled: boolean; initialError?: string; justSetUp: boolean }) {
  const [error, setError] = useState(initialError ? MESSAGES[initialError] ?? "Sign-in failed. Try again." : null);
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  // Before hydration the browser would submit this form itself, so the button waits for React.
  useEffect(() => setReady(true), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const result = await signIn("credentials", {
      email: form.get("email"), password: form.get("password"), totp: form.get("totp") ?? "", redirect: false,
    });
    if (result?.ok && !result.error) {
      window.location.assign("/");
      return;
    }
    setBusy(false);
    if (result?.code === "mfa_required") setNeedsCode(true);
    else setError(MESSAGES[result?.code ?? ""] ?? "Sign-in failed. Try again.");
  }

  return (
    <div className="space-y-4">
      {justSetUp && <Alert tone="info">Your password is set. You can sign in now.</Alert>}
      {error && <Alert>{error}</Alert>}
      {/* POST, so that even a native submit could never put a password in the URL or server logs. */}
      <form method="post" onSubmit={submit} className="space-y-3">
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        {needsCode && <Field label="Authenticator code" name="totp" inputMode="numeric" autoComplete="one-time-code" autoFocus required />}
        <Button type="submit" disabled={busy || !ready} className="w-full">{busy ? "Signing in..." : "Sign in"}</Button>
      </form>
      <Button variant="outline" className="w-full" disabled={!googleEnabled} onClick={() => signIn("google", { redirectTo: "/" })}>
        Continue with Google
      </Button>
      {!googleEnabled && <p className="text-xs text-muted-foreground">Google sign-in is off because GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set.</p>}
      <p className="text-xs text-muted-foreground">Access is by invitation only.</p>
    </div>
  );
}

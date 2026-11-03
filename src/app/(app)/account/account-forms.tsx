"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";

type Enrollment = { secret: string; qrDataUrl: string };

export function AccountForms({ mfaEnabled }: { mfaEnabled: boolean }) {
  const [enabled, setEnabled] = useState(mfaEnabled);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // Before hydration the browser would submit these forms itself, so the buttons wait for React.
  useEffect(() => setReady(true), []);

  async function run(action: () => Promise<void>) {
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  }

  const changePassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    return run(async () => {
      await api("/api/v1/me/password", { method: "POST", body: { currentPassword: form.get("current"), newPassword: form.get("next") } });
      // Changing a password ends every session, including this one.
      window.location.assign("/login");
    });
  };

  const confirmMfa = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    return run(async () => {
      await api("/api/v1/me/mfa/confirm", { method: "POST", body: { code: form.get("code") } });
      setEnabled(true);
      setEnrollment(null);
      setNotice("Two-factor authentication is on.");
    });
  };

  const disableMfa = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    return run(async () => {
      await api("/api/v1/me/mfa", { method: "DELETE", body: { code: form.get("code") } });
      setEnabled(false);
      setNotice("Two-factor authentication is off.");
    });
  };

  return (
    <div className="grid max-w-3xl gap-4">
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      <Card>
        <CardHeader><CardTitle>Change password</CardTitle></CardHeader>
        <CardContent>
        <form method="post" onSubmit={changePassword} className="max-w-md space-y-3">
        <Field label="Current password" name="current" type="password" autoComplete="current-password" />
        <Field label="New password (at least 12 characters)" name="next" type="password" autoComplete="new-password" minLength={12} required />
        <Button type="submit" disabled={!ready}>Change password</Button>
        </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Two-factor authentication</CardTitle></CardHeader>
        <CardContent className="max-w-md space-y-3">
        {enabled ? (
          <form method="post" onSubmit={disableMfa} className="space-y-3">
            <p className="text-sm text-muted-foreground">On. Enter a current code to turn it off.</p>
            <Field label="Authenticator code" name="code" inputMode="numeric" autoComplete="one-time-code" required />
            <Button type="submit" variant="outline">Turn off</Button>
          </form>
        ) : enrollment ? (
          <form method="post" onSubmit={confirmMfa} className="space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={enrollment.qrDataUrl} alt="QR code for your authenticator app" width={180} height={180} />
            <p className="text-sm text-muted-foreground">Scan this, or enter the key: <code data-testid="mfa-secret">{enrollment.secret}</code></p>
            <Field label="Authenticator code" name="code" inputMode="numeric" autoComplete="one-time-code" required />
            <Button type="submit">Confirm</Button>
          </form>
        ) : (
          <Button variant="outline" onClick={() => run(async () => setEnrollment(await api<Enrollment>("/api/v1/me/mfa", { method: "POST" })))}>
            Set up authenticator app
          </Button>
        )}
        </CardContent>
      </Card>
    </div>
  );
}

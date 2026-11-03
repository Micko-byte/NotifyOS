"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Field } from "@/components/ui";
import { api } from "@/lib/client/api";

type Enrollment = { secret: string; qrDataUrl: string };

export function AccountForms({ mfaEnabled }: { mfaEnabled: boolean }) {
  const [enabled, setEnabled] = useState(mfaEnabled);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
    <div className="max-w-md space-y-8">
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      <form onSubmit={changePassword} className="space-y-3">
        <h2 className="font-semibold">Change password</h2>
        <Field label="Current password" name="current" type="password" autoComplete="current-password" />
        <Field label="New password (at least 12 characters)" name="next" type="password" autoComplete="new-password" minLength={12} required />
        <Button type="submit">Change password</Button>
      </form>

      <div className="space-y-3">
        <h2 className="font-semibold">Two-factor authentication</h2>
        {enabled ? (
          <form onSubmit={disableMfa} className="space-y-3">
            <p className="text-sm text-muted">On. Enter a current code to turn it off.</p>
            <Field label="Authenticator code" name="code" inputMode="numeric" autoComplete="one-time-code" required />
            <Button type="submit" variant="secondary">Turn off</Button>
          </form>
        ) : enrollment ? (
          <form onSubmit={confirmMfa} className="space-y-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={enrollment.qrDataUrl} alt="QR code for your authenticator app" width={180} height={180} />
            <p className="text-sm text-muted">Scan this, or enter the key: <code data-testid="mfa-secret">{enrollment.secret}</code></p>
            <Field label="Authenticator code" name="code" inputMode="numeric" autoComplete="one-time-code" required />
            <Button type="submit">Confirm</Button>
          </form>
        ) : (
          <Button variant="secondary" onClick={() => run(async () => setEnrollment(await api<Enrollment>("/api/v1/me/mfa", { method: "POST" })))}>
            Set up authenticator app
          </Button>
        )}
      </div>
    </div>
  );
}

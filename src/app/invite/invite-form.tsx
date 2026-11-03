"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

export function InviteForm() {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.hash.slice(1)).get("token");
    // Effects run twice in React Strict Mode, and the second run finds the fragment already removed.
    setToken((current) => current ?? fromUrl);
    // Remove the token from the address bar and browser history.
    if (fromUrl) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("confirm")) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/invitations/accept", { method: "POST", body: { token, password: form.get("password"), name: form.get("name") || undefined } });
      window.location.assign("/login?setup=1");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  if (token === undefined) return null;
  if (token === null) return <Alert>This page needs the full link, which is hidden from the address bar once opened. Open the original link again, or ask an administrator for a new one.</Alert>;

  return (
    <form method="post" onSubmit={submit} className="space-y-3">
      {error && <Alert>{error}</Alert>}
      <Field label="Your name" name="name" autoComplete="name" />
      <Field label="New password (at least 12 characters)" name="password" type="password" autoComplete="new-password" minLength={12} required />
      <Field label="Confirm password" name="confirm" type="password" autoComplete="new-password" required />
      <Button type="submit" disabled={busy} className="w-full">{busy ? "Saving..." : "Set password"}</Button>
    </form>
  );
}

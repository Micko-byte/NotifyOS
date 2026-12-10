"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";

export function EmailPreference({ enabled, emailAvailable }: { enabled: boolean; emailAvailable: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function change(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/me/preferences", { method: "PUT", body: { emailNotifications: next } });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>Email notifications</CardTitle>
        <CardDescription>
          {emailAvailable ? "New notifications are also emailed to you, grouped into one message at a time." : "Email is not set up for Notify OS yet, so notifications only appear here."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" className="size-5 accent-primary" checked={enabled} disabled={busy} onChange={(event) => change(event.target.checked)} data-testid="email-notifications" />
          Email me my notifications
        </label>
        {error && <Alert>{error}</Alert>}
      </CardContent>
    </Card>
  );
}

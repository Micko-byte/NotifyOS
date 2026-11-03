"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

/** A button that calls the API and refreshes the page, showing any refusal beside it. */
export function ActionButton({ url, method = "POST", body, label, confirm, variant = "outline", redirectTo }: {
  url: string; method?: string; body?: unknown; label: string; confirm?: string; variant?: "default" | "outline" | "ghost"; redirectTo?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        variant={variant}
        size="sm"
        disabled={busy}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true);
          setError(null);
          try {
            await api(url, { method, body });
            if (redirectTo) router.push(redirectTo);
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Something went wrong");
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </Button>
      {error && <span role="alert" className="max-w-sm text-xs text-destructive">{error}</span>}
    </span>
  );
}

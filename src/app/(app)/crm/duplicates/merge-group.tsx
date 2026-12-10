"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/client/api";

type Record = { id: string; label: string; href: string };

/** Pick the record to keep; every other record in the group is merged into it and archived. */
export function MergeGroup({ type, groupKey, records, canMerge }: { type: "organisation" | "contact"; groupKey: string; records: Record[]; canMerge: boolean }) {
  const router = useRouter();
  const [keep, setKeep] = useState<Record | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const others = keep ? records.filter((r) => r.id !== keep.id) : [];

  async function merge() {
    if (!keep) return;
    setBusy(true);
    setError(null);
    try {
      for (const other of others) await api("/api/v1/crm/merge", { method: "POST", body: { type, keepId: keep.id, mergeId: other.id } });
      setKeep(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The merge failed");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li data-testid={`duplicate-group-${type}`}>
      <span className="font-mono text-xs text-muted-foreground">{groupKey}</span>
      <ul className="mt-1 space-y-1">
        {records.map((record) => (
          <li key={record.id} className="flex items-center justify-between gap-2">
            <Link href={record.href} className="min-w-0 truncate underline-offset-2 hover:underline">{record.label}</Link>
            {canMerge && <Button variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={() => setKeep(record)}>Keep this</Button>}
          </li>
        ))}
      </ul>
      <Dialog open={!!keep} onOpenChange={(open) => { if (!open) { setKeep(null); setError(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Merge into {keep?.label}?</DialogTitle>
            <DialogDescription>
              {others.length === 1 ? "The other record" : `The other ${others.length} records`} will be archived, and everything linked to them
              ({type === "organisation" ? "contacts, activities, deals, projects, invoices and leads" : "activities, deals and leads"}) moves to the one you keep.
              Empty details on the kept record are filled in from the others. This is recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc pl-5 text-sm">{others.map((o) => <li key={o.id}>{o.label}</li>)}</ul>
          {error && <Alert>{error}</Alert>}
          <DialogFooter><Button onClick={merge} disabled={busy}>{busy ? "Merging..." : "Merge"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

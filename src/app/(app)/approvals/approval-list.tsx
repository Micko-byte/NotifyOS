"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api } from "@/lib/client/api";
import { formatDate, titleCase } from "@/lib/format";

type Item = {
  id: string; action: string; entityId: string; summary: string; status: string; decisionNote: string | null; decidedAt: string | null; createdAt: string;
  requestedBy: string; requesterName: string; deciderName: string | null;
};

export function ApprovalList({ items, currentUserId, canResubmit, draftInvoiceIds }: { items: Item[]; currentUserId: string; canResubmit: boolean; draftInvoiceIds: string[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = items.filter((item) => item.status === "PENDING");
  const decided = items.filter((item) => item.status !== "PENDING");
  // A newer request may already exist for an invoice, so only its latest rejection offers a resubmit.
  const latestByEntity = new Set<string>();
  const resubmittable = new Set(decided.filter((item) => {
    if (latestByEntity.has(item.entityId)) return false;
    latestByEntity.add(item.entityId);
    return item.status === "REJECTED" && draftInvoiceIds.includes(item.entityId);
  }).map((item) => item.id));

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setRejecting(null);
      router.refresh();
    } catch (err) {
      setRejecting(null);
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  function reject(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note"));
    return run(() => api(`/api/v1/approvals/${id}/decide`, { method: "POST", body: { approved: false, note } }));
  }

  return (
    <div className="space-y-6">
      {error && <Alert>{error}</Alert>}
      <Card>
        <CardHeader><CardTitle>Waiting for a decision</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">
            {pending.map((item) => {
              const own = item.requestedBy === currentUserId;
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid="approval-pending">
                  <div>
                    <p className="font-medium">{item.summary}</p>
                    <p className="text-xs text-muted-foreground">Requested by {item.requesterName} on {formatDate(item.createdAt)}</p>
                  </div>
                  {own ? <Badge variant="outline">Your request: someone else must decide</Badge> : (
                    <div className="flex gap-2">
                      <Button disabled={busy} onClick={() => run(async () => {
                        const result = await api<{ executionError?: string } | undefined>(`/api/v1/approvals/${item.id}/decide`, { method: "POST", body: { approved: true } });
                        if (result?.executionError) throw new Error(`Approved, but it could not be carried out: ${result.executionError}`);
                      })}>Approve</Button>
                      <Dialog open={rejecting === item.id} onOpenChange={(open) => setRejecting(open ? item.id : null)}>
                        <DialogTrigger asChild><Button variant="outline">Reject</Button></DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Reject this request?</DialogTitle>
                            <DialogDescription>{item.summary}</DialogDescription>
                          </DialogHeader>
                          <form onSubmit={(event) => reject(event, item.id)} className="space-y-3">
                            <Field label="Reason" name="note" required />
                            <DialogFooter><Button type="submit" disabled={busy}>Reject</Button></DialogFooter>
                          </form>
                        </DialogContent>
                      </Dialog>
                    </div>
                  )}
                </li>
              );
            })}
            {pending.length === 0 && <li className="py-3 text-muted-foreground">Nothing is waiting for approval.</li>}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Decided</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">
            {decided.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid="approval-decided">
                <div>
                  <p>{item.summary} <Badge variant={item.status === "APPROVED" ? "default" : "destructive"}>{titleCase(item.status)}</Badge></p>
                  <p className="text-xs text-muted-foreground">
                    {item.deciderName} on {formatDate(item.decidedAt)}{item.decisionNote ? `: ${item.decisionNote}` : ""}
                  </p>
                </div>
                {canResubmit && resubmittable.has(item.id) && item.action === "invoice.issue" && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => api(`/api/v1/invoices/${item.entityId}/submit`, { method: "POST" }))}>Resubmit</Button>
                )}
              </li>
            ))}
            {decided.length === 0 && <li className="py-3 text-muted-foreground">Nothing decided yet.</li>}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

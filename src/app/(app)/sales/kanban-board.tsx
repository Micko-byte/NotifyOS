"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/client/api";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";

const STAGES = ["NEW", "QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as const;
type Stage = (typeof STAGES)[number];

type Deal = {
  id: string; title: string; stage: Stage; value: string; currency: string; probability: number; expectedCloseDate: string | null;
  organisation: { id: string; name: string }; owner: { email: string; name: string | null } | null;
};
type Pending = { deal: Deal; stage: "WON" | "LOST" };

export function KanbanBoard({ deals, totals, canWrite }: { deals: Deal[]; totals: Record<string, { currency: string; amount: string }[]>; canWrite: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [overStage, setOverStage] = useState<Stage | null>(null);
  const [busy, setBusy] = useState(false);

  async function move(deal: Deal, stage: Stage, lostReason?: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/opportunities/${deal.id}/stage`, { method: "POST", body: { stage, expectedStage: deal.stage, lostReason } });
      setPending(null);
      router.refresh();
    } catch (err) {
      setPending(null);
      setError(err instanceof Error ? err.message : "Could not move this deal");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function requestMove(deal: Deal, stage: Stage) {
    if (stage === deal.stage) return;
    // These two change more than the stage, so they always ask first.
    if (stage === "WON" || stage === "LOST") setPending({ deal, stage });
    else void move(deal, stage);
  }

  function drop(stage: Stage, id: string) {
    setOverStage(null);
    const deal = deals.find((d) => d.id === id);
    if (deal) requestMove(deal, stage);
  }

  function confirmLost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) void move(pending.deal, "LOST", String(new FormData(event.currentTarget).get("reason")));
  }

  return (
    <>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 sm:snap-none" data-testid="kanban">
        {STAGES.map((stage) => {
          const cards = deals.filter((deal) => deal.stage === stage);
          return (
            <div
              key={stage}
              data-testid={`column-${stage}`}
              onDragOver={canWrite ? (event) => { event.preventDefault(); setOverStage(stage); } : undefined}
              onDragLeave={canWrite ? () => setOverStage(null) : undefined}
              onDrop={canWrite ? (event) => { event.preventDefault(); drop(stage, event.dataTransfer.getData("text/plain")); } : undefined}
              className={cn("flex w-[82vw] max-w-72 shrink-0 snap-start flex-col rounded-lg sm:w-60 border bg-muted/50 p-2 xl:w-auto xl:min-w-40 xl:flex-1 xl:shrink", overStage === stage && "border-ring bg-accent/40")}
            >
              <div className="mb-2 px-1">
                <h2 className="flex items-center justify-between text-sm font-semibold">{titleCase(stage)} <span className="text-xs font-normal text-muted-foreground">{cards.length}</span></h2>
                {totals[stage]?.map((total) => <p key={total.currency} className="text-xs text-muted-foreground">{formatMoney(total.amount, total.currency)}</p>)}
              </div>
              <ul className="flex flex-1 flex-col gap-2">
                {cards.map((deal) => (
                  <li
                    key={deal.id}
                    data-testid={`deal-${deal.title}`}
                    draggable={canWrite && deal.stage !== "WON"}
                    onDragStart={(event) => event.dataTransfer.setData("text/plain", deal.id)}
                    className={cn("rounded-md border bg-card p-2.5 text-sm shadow-xs", canWrite && deal.stage !== "WON" && "cursor-grab active:cursor-grabbing")}
                  >
                    <Link href={`/sales/opportunities/${deal.id}`} className="font-medium underline-offset-2 hover:underline">{deal.title}</Link>
                    <p className="text-xs text-muted-foreground">{deal.organisation.name}</p>
                    <p className="mt-1 font-medium">{formatMoney(deal.value, deal.currency)}</p>
                    <p className="text-xs text-muted-foreground">
                      {deal.probability}%{deal.expectedCloseDate ? ` · closes ${formatDate(deal.expectedCloseDate)}` : ""}
                    </p>
                    {canWrite && deal.stage !== "WON" && (
                      <select
                        aria-label={`Move ${deal.title}`}
                        value={deal.stage}
                        disabled={busy}
                        onChange={(event) => requestMove(deal, event.target.value as Stage)}
                        className="mt-2 h-9 w-full rounded-md border border-input bg-transparent px-1.5 text-base sm:h-7 sm:text-xs"
                      >
                        {STAGES.map((option) => <option key={option} value={option}>{titleCase(option)}</option>)}
                      </select>
                    )}
                  </li>
                ))}
                {cards.length === 0 && <li className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">No deals</li>}
              </ul>
            </div>
          );
        })}
      </div>

      <Dialog open={pending?.stage === "WON"} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark {pending?.deal.title} as won?</DialogTitle>
            <DialogDescription>This cannot be undone. It will:</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>Make {pending?.deal.organisation.name} a client</li>
            <li>Create a project</li>
            <li>Create an invoice from the accepted quotation, or from the deal value plus default tax</li>
            <li>Send that invoice for approval by someone other than you. It is not issued until then.</li>
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>Cancel</Button>
            <Button disabled={busy} onClick={() => pending && move(pending.deal, "WON")}>{busy ? "Working..." : "Mark as won"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={pending?.stage === "LOST"} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Why was {pending?.deal.title} lost?</DialogTitle>
            <DialogDescription>The reason stays on the deal for later review.</DialogDescription>
          </DialogHeader>
          <form onSubmit={confirmLost} className="space-y-3">
            <Field label="Reason" name="reason" required />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPending(null)}>Cancel</Button>
              <Button type="submit" disabled={busy}>Mark as lost</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

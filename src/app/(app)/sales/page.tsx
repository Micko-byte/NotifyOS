import Decimal from "decimal.js";
import { hasPermission } from "@services/rbac";
import { listBoard, salesReferenceData, STAGES } from "@services/sales";
import { toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { KanbanBoard } from "./kanban-board";
import { NewOpportunity } from "./sales-forms";

export default async function PipelinePage() {
  const user = await requireUser("sales.read");
  const canWrite = hasPermission(user, "sales.write");
  const [deals, reference] = await Promise.all([listBoard(db), canWrite ? salesReferenceData(db) : null]);

  // Column totals are worked out here with Decimal and sent as strings, one per currency.
  const totals = Object.fromEntries(STAGES.map((stage) => {
    const byCurrency = new Map<string, Decimal>();
    for (const deal of deals.filter((d) => d.stage === stage)) {
      byCurrency.set(deal.currency, (byCurrency.get(deal.currency) ?? new Decimal(0)).plus(deal.value.toString()));
    }
    return [stage, [...byCurrency].map(([currency, amount]) => ({ currency, amount: amount.toFixed(2) }))];
  }));

  return (
    <>
      {reference && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Drag a card, or use its menu, to change stage.</p>
          <NewOpportunity
            organisations={reference.organisations.map((o) => ({ value: o.id, label: o.name }))}
            currencies={reference.currencies.map((c) => c.code)}
          />
        </div>
      )}
      <KanbanBoard deals={toClient(deals)} totals={totals} canWrite={canWrite} />
    </>
  );
}

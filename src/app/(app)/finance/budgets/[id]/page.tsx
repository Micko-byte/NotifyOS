import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { hasPermission } from "@services/rbac";
import { budgetVsActual } from "@services/reports";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { PostButton } from "../../finance-forms";

export default async function BudgetPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("finance.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const budget = await budgetVsActual(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const kes = (amount: string) => formatMoney(amount, "KES");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{budget.name}</h2>
          <p className="text-sm text-muted-foreground">{formatDate(budget.periodStart)} to {formatDate(budget.periodEnd)}. Actuals are from posted journals. A positive variance is good: more revenue or less spending than planned.</p>
        </div>
        {hasPermission(user, "finance.write") && <PostButton url={`/api/v1/budgets/${budget.id}`} method="DELETE" label="Delete" variant="ghost" confirm="Delete this budget?" />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Account</TableHead><TableHead className="text-right">Budget</TableHead><TableHead className="text-right">Actual</TableHead><TableHead className="text-right">Variance</TableHead></TableRow></TableHeader>
          <TableBody>
            {budget.rows.map((row) => (
              <TableRow key={row.accountId} data-testid={`budget-${row.code}`}>
                <TableCell>{row.code} {row.name}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{kes(row.budget)}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{kes(row.actual)}</TableCell>
                <TableCell className={`text-right whitespace-nowrap ${row.variance.startsWith("-") ? "text-destructive" : ""}`}>{kes(row.variance)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

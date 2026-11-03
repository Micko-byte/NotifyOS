import Link from "next/link";
import { listAccounts, listBudgets } from "@services/finance";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewBudget } from "../finance-forms";

export default async function BudgetsPage() {
  const user = await requireUser("finance.read");
  const canWrite = hasPermission(user, "finance.write");
  const [budgets, accounts] = await Promise.all([listBudgets(db), canWrite ? listAccounts(db, { activeOnly: true }) : []]);
  return (
    <>
      {canWrite && <div className="mb-4 flex justify-end"><NewBudget accounts={accounts.filter((a) => a.type === "REVENUE" || a.type === "EXPENSE").map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))} /></div>}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Period</TableHead><TableHead>Accounts</TableHead></TableRow></TableHeader>
          <TableBody>
            {budgets.map((budget) => (
              <TableRow key={budget.id}>
                <TableCell><Link href={`/finance/budgets/${budget.id}`} className="font-medium underline-offset-2 hover:underline">{budget.name}</Link></TableCell>
                <TableCell>{formatDate(budget.periodStart)} to {formatDate(budget.periodEnd)}</TableCell>
                <TableCell>{budget._count.lines}</TableCell>
              </TableRow>
            ))}
            {budgets.length === 0 && <EmptyRow colSpan={3}>No budgets yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

import Link from "next/link";
import { listAccounts, listExpenses, listTaxRates, listVendors } from "@services/finance";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewExpense, PayExpense, ReasonAction } from "../finance-forms";

export default async function ExpensesPage() {
  const user = await requireUser("finance.read");
  const canWrite = hasPermission(user, "finance.write");
  const items = toClient(await listExpenses(db));
  const [accounts, vendors, taxRates, currencies] = canWrite
    ? await Promise.all([listAccounts(db, { activeOnly: true }), listVendors(db), listTaxRates(db), db.currency.findMany()])
    : [[], [], [], []];
  const [projects, campaigns] = canWrite
    ? await Promise.all([db.project.findMany({ orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }), db.campaign.findMany({ orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } })])
    : [[], []];
  const bankAccounts = accounts.filter((a) => a.isCash).map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }));
  return (
    <>
      {canWrite && (
        <div className="mb-4 flex justify-end">
          <NewExpense
            accounts={accounts.filter((a) => (a.type === "EXPENSE" || a.type === "ASSET") && !a.isCash && !a.systemKey).map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
            bankAccounts={bankAccounts}
            vendors={vendors.map((v) => ({ value: v.id, label: v.name }))}
            taxRates={taxRates.filter((t) => t.active).map((t) => ({ code: t.code, name: t.name }))}
            currencies={currencies.map((c) => c.code)}
            projects={projects.map((p) => ({ value: p.id, label: p.name }))}
            campaigns={campaigns.map((c) => ({ value: c.id, label: c.name }))}
          />
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Date</TableHead><TableHead>Description</TableHead><TableHead>Vendor</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id} data-testid={`expense-${row.description}`}>
                <TableCell><Link href={`/finance/journals/${row.journalEntryId}`} className="font-medium underline-offset-2 hover:underline">{row.number}</Link></TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(row.date)}</TableCell>
                <TableCell>{row.description}</TableCell>
                <TableCell>{row.vendor?.name}</TableCell>
                <TableCell>{row.account.name}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{formatMoney(row.totalAmount, row.currency)}</TableCell>
                <TableCell><Badge variant={row.status === "VOID" ? "destructive" : row.status === "PAID" ? "default" : "outline"}>{titleCase(row.status)}</Badge></TableCell>
                <TableCell>
                  {canWrite && row.status !== "VOID" && (
                    <div className="flex flex-wrap gap-1.5">
                      {row.status === "UNPAID" && <PayExpense id={row.id} bankAccounts={bankAccounts} />}
                      <ReasonAction label="Void" title={`Void ${row.number}`} description="Reverses this expense in the ledger." url={`/api/v1/expenses/${row.id}/void`} />
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={8}>No expenses yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

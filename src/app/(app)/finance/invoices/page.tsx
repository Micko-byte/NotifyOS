import Link from "next/link";
import { listInvoices, listTaxRates } from "@services/finance";
import { hasPermission } from "@services/rbac";
import { salesReferenceData } from "@services/sales";
import { EmptyRow, Pager, SearchForm } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { InvoiceDialog } from "../finance-forms";

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await requireUser("finance.read");
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 100) || undefined;
  const { items, total, page, pageSize } = await listInvoices(db, { q, page: Number.parseInt(params.page ?? "1", 10) || 1 });
  const canWrite = hasPermission(user, "finance.write");
  const reference = canWrite ? await salesReferenceData(db) : null;
  const projects = canWrite ? await db.project.findMany({ orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }) : [];
  const taxRates = canWrite ? (await listTaxRates(db)).filter((rate) => rate.active) : [];
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchForm q={q} placeholder="Search invoices" />
        {reference && reference.organisations.length > 0 && (
          <InvoiceDialog organisations={reference.organisations.map((o) => ({ value: o.id, label: o.name }))} currencies={reference.currencies.map((c) => c.code)} taxRates={taxRates.map((t) => ({ code: t.code, name: t.name }))} projects={projects.map((p) => ({ value: p.id, label: p.name }))} />
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Client</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Balance</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id} data-testid={`invoice-${row.number}`}>
                <TableCell><Link href={`/finance/invoices/${row.id}`} className="font-medium underline-offset-2 hover:underline">{row.number}</Link></TableCell>
                <TableCell>{row.organisation.name}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(row.dueAt)}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{formatMoney(row.total.toFixed(2), row.currency)}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{formatMoney(row.balance, row.currency)}</TableCell>
                <TableCell><Badge variant={row.status === "VOID" ? "destructive" : row.status === "PAID" || row.status === "ISSUED" ? "default" : "outline"}>{titleCase(row.status)}</Badge></TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={6}>{q ? "No invoices match that search." : "No invoices yet. Win a deal or create one here."}</EmptyRow>}
          </TableBody>
        </Table>
      </div>
      <Pager basePath="/finance/invoices" q={q} page={page} pageSize={pageSize} total={total} />
    </>
  );
}

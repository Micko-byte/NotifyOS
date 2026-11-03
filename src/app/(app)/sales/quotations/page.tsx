import Link from "next/link";
import { hasPermission } from "@services/rbac";
import { listQuotations, openOpportunityOptions, salesReferenceData } from "@services/sales";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewQuotation, StatusButtons } from "../sales-forms";

export default async function QuotationsPage() {
  const user = await requireUser("sales.read");
  const canWrite = hasPermission(user, "sales.write");
  const [rows, deals, reference] = await Promise.all([listQuotations(db), canWrite ? openOpportunityOptions(db) : [], canWrite ? salesReferenceData(db) : null]);
  const items = toClient(rows);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Notify OS has no email provider yet, so send quotations yourself and record the outcome here.</p>
        {canWrite && reference && deals.length > 0 && (
          <NewQuotation
            opportunities={deals.map((d) => ({ value: d.id, label: `${d.title} (${d.organisation.name})`, currency: d.currency }))}
            currencies={reference.currencies.map((c) => c.code)}
            taxRates={reference.taxRates.map((t) => ({ code: t.code, name: t.name }))}
          />
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Deal</TableHead><TableHead>Subtotal</TableHead><TableHead>Tax</TableHead><TableHead>Total</TableHead><TableHead>Valid until</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id} data-testid={`quotation-${row.number}`}>
                <TableCell className="font-medium">{row.number}</TableCell>
                <TableCell><Link href={`/sales/opportunities/${row.opportunity.id}`} className="underline-offset-2 hover:underline">{row.opportunity.title}</Link><span className="block text-xs text-muted-foreground">{row.opportunity.organisation.name}</span></TableCell>
                <TableCell>{formatMoney(row.subtotal, row.currency)}</TableCell>
                <TableCell>{formatMoney(row.tax, row.currency)}</TableCell>
                <TableCell className="font-medium">{formatMoney(row.total, row.currency)}</TableCell>
                <TableCell>{formatDate(row.validUntil)}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(row.status)}</Badge></TableCell>
                <TableCell>{canWrite && <StatusButtons url={`/api/v1/quotations/${row.id}`} status={row.status} canDelete />}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={8}>No quotations yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

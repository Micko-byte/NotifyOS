import Link from "next/link";
import { listAccounts } from "@services/finance";
import { listJournals } from "@services/ledger";
import { hasPermission } from "@services/rbac";
import { EmptyRow, Pager } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { JournalDialog } from "../finance-forms";

export default async function JournalsPage({ searchParams }: { searchParams: Promise<{ page?: string; accountId?: string; status?: string }> }) {
  const user = await requireUser("finance.read");
  const params = await searchParams;
  const accountId = /^[0-9a-f-]{36}$/i.test(params.accountId ?? "") ? params.accountId : undefined;
  const status = params.status === "DRAFT" || params.status === "POSTED" ? params.status : undefined;
  const { items, total, page, pageSize } = await listJournals(db, { accountId, status, page: Number.parseInt(params.page ?? "1", 10) || 1 });
  const canWrite = hasPermission(user, "finance.write");
  const accounts = canWrite ? await listAccounts(db, { activeOnly: true }) : [];
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{accountId ? "Journals touching one account." : "Every journal, newest first."} {accountId && <Link href="/finance/journals" className="underline">Show all</Link>}</p>
        {canWrite && <JournalDialog accounts={accounts.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))} />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Reference</TableHead><TableHead>Date</TableHead><TableHead>Description</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id} data-testid={`journal-${row.description}`}>
                <TableCell><Link href={`/finance/journals/${row.id}`} className="font-medium underline-offset-2 hover:underline">{row.reference}</Link></TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(row.date)}</TableCell>
                <TableCell className="max-w-sm truncate">{row.description}</TableCell>
                <TableCell>{titleCase(row.sourceType)}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{formatMoney(row.total, "KES")}</TableCell>
                <TableCell>
                  <Badge variant={row.status === "POSTED" ? "default" : "outline"}>{titleCase(row.status)}</Badge>
                  {row.reversedBy && <Badge variant="destructive" className="ml-1">Reversed</Badge>}
                </TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={6}>No journals yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
      <Pager basePath="/finance/journals" page={page} pageSize={pageSize} total={total} />
    </>
  );
}

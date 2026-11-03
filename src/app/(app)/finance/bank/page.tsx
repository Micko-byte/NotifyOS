import Link from "next/link";
import { reconciliation } from "@services/bank";
import { listAccounts } from "@services/finance";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { ImportStatement, MatchLine, PostButton } from "../finance-forms";

export default async function BankPage({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  const user = await requireUser("finance.read");
  const params = await searchParams;
  const canWrite = hasPermission(user, "finance.write");
  const accounts = (await listAccounts(db, { activeOnly: true })).filter((account) => account.isCash);
  const selected = accounts.find((account) => account.id === params.account) ?? accounts[0];
  if (!selected) return <p className="text-sm text-muted-foreground">Add a cash or bank account under Accounts first.</p>;
  const data = toClient(await reconciliation(db, selected.id));
  const kes = (amount: string) => formatMoney(amount, "KES");
  const stats = [
    ["Book balance", kes(data.bookBalance)],
    ["Lines matched", String(data.matchedCount)],
    ["Statement lines not in the books", kes(data.unmatchedStatementTotal)],
    ["In the books, not on a statement", kes(data.outstandingLedgerTotal)],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {accounts.map((account) => <Button key={account.id} size="sm" variant={account.id === selected.id ? "default" : "outline"} asChild><Link href={`/finance/bank?account=${account.id}`}>{account.name}</Link></Button>)}
        </div>
        {canWrite && <ImportStatement accountId={selected.id} />}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(([label, value]) => (
          <Card key={label}><CardHeader><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle><p className="text-lg font-semibold" data-testid={`bank-${label}`}>{value}</p></CardHeader></Card>
        ))}
      </div>
      <h2 className="font-semibold">Statement lines</h2>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Reconciliation</TableHead></TableRow></TableHeader>
          <TableBody>
            {data.statementLines.map((line) => (
              <TableRow key={line.id} data-testid={`statement-${line.description}`}>
                <TableCell className="whitespace-nowrap">{formatDate(line.date)}</TableCell>
                <TableCell>{line.description}{line.reference && <span className="block text-xs text-muted-foreground">{line.reference}</span>}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{kes(line.amount)}</TableCell>
                <TableCell>
                  {line.match ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge>Matched</Badge>
                      <Link href={`/finance/journals/${line.match.entryId}`} className="text-xs underline">{line.match.reference}</Link>
                      {canWrite && <PostButton url={`/api/v1/bank/matches/${line.match.id}`} method="DELETE" label="Unmatch" variant="ghost" />}
                    </div>
                  ) : canWrite ? (
                    <MatchLine statementLineId={line.id} candidates={line.candidates.map((c) => ({ value: c.id, label: `${c.reference} · ${formatDate(c.date)} · ${c.description}` }))} />
                  ) : <Badge variant="outline">Unmatched</Badge>}
                </TableCell>
              </TableRow>
            ))}
            {data.statementLines.length === 0 && <EmptyRow colSpan={4}>No statement imported yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
      <h2 className="font-semibold">In the books, not on a statement</h2>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Journal</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
          <TableBody>
            {data.outstanding.map((line) => (
              <TableRow key={line.id}>
                <TableCell className="whitespace-nowrap">{formatDate(line.date)}</TableCell>
                <TableCell><Link href={`/finance/journals/${line.entryId}`} className="underline-offset-2 hover:underline">{line.reference}</Link></TableCell>
                <TableCell>{line.description}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{kes(line.amount)}</TableCell>
              </TableRow>
            ))}
            {data.outstanding.length === 0 && <EmptyRow colSpan={4}>Nothing outstanding.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

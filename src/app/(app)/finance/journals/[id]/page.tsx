import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { listAccounts } from "@services/finance";
import { getJournal } from "@services/ledger";
import { hasPermission } from "@services/rbac";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import Decimal from "decimal.js";
import { JournalDialog, PostButton, ReasonAction } from "../../finance-forms";

export default async function JournalPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("finance.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const raw = await getJournal(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const journal = toClient(raw);
  const canWrite = hasPermission(user, "finance.write");
  const draft = journal.status === "DRAFT";
  const accounts = canWrite && draft ? await listAccounts(db, { activeOnly: true }) : [];
  const sum = (field: "debit" | "credit") => journal.lines.reduce((total, line) => total.plus(line[field]), new Decimal(0)).toFixed(2);
  const debit = sum("debit");
  const credit = sum("credit");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            {journal.reference} <Badge variant={draft ? "outline" : "default"}>{titleCase(journal.status)}</Badge>
            {journal.reversedBy && <Badge variant="destructive">Reversed</Badge>}
          </h2>
          <p className="text-sm text-muted-foreground">{formatDate(journal.date)} · {journal.description}</p>
          {journal.currency !== "KES" && <p className="text-sm text-muted-foreground">Source document in {journal.currency} at {journal.exchangeRate} KES per unit. Amounts below are in KES.</p>}
          {journal.reversedBy && <p className="text-sm">Reversed by <Link href={`/finance/journals/${journal.reversedBy.id}`} className="underline">{journal.reversedBy.reference}</Link></p>}
          {journal.reverses && <p className="text-sm">Reverses <Link href={`/finance/journals/${journal.reverses.id}`} className="underline">{journal.reverses.reference}</Link></p>}
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-start gap-2">
            {draft && <JournalDialog accounts={accounts.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))} journal={journal} />}
            {draft && <PostButton url={`/api/v1/journals/${journal.id}/post`} label="Post" confirm="Post this journal? It cannot be changed after posting, only reversed." />}
            {draft && <PostButton url={`/api/v1/journals/${journal.id}`} method="DELETE" label="Delete draft" variant="ghost" confirm="Delete this draft?" />}
            {!draft && journal.sourceType === "MANUAL" && !journal.reversedBy && !journal.reverses && (
              <ReasonAction label="Reverse" title={`Reverse ${journal.reference}`} description="Posts a new journal with the lines swapped. The original stays as it is." url={`/api/v1/journals/${journal.id}/reverse`} />
            )}
          </div>
        )}
      </div>
      <div className="max-w-3xl overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Account</TableHead><TableHead>Memo</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
          <TableBody>
            {journal.lines.map((line) => (
              <TableRow key={line.id}>
                <TableCell>{line.account.code} {line.account.name}</TableCell>
                <TableCell>{line.memo}</TableCell>
                <TableCell className="text-right">{new Decimal(line.debit).isZero() ? "" : formatMoney(line.debit, "KES")}</TableCell>
                <TableCell className="text-right">{new Decimal(line.credit).isZero() ? "" : formatMoney(line.credit, "KES")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow><TableCell colSpan={2}>Total</TableCell><TableCell className="text-right">{formatMoney(debit, "KES")}</TableCell><TableCell className="text-right">{formatMoney(credit, "KES")}</TableCell></TableRow>
          </TableFooter>
        </Table>
      </div>
      {draft && debit !== credit && <p role="status" className="text-sm text-destructive">Out of balance by {formatMoney(new Decimal(debit).minus(credit).abs().toFixed(2), "KES")}. It cannot be posted until it balances.</p>}
      {journal.postedBy && <p className="text-xs text-muted-foreground">Posted by {journal.postedBy.name ?? journal.postedBy.email}</p>}
    </div>
  );
}

import Link from "next/link";
import { hasPermission } from "@services/rbac";
import { listProposals, openOpportunityOptions } from "@services/sales";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewProposal, StatusButtons } from "../sales-forms";

export default async function ProposalsPage() {
  const user = await requireUser("sales.read");
  const canWrite = hasPermission(user, "sales.write");
  const [items, deals] = await Promise.all([listProposals(db), canWrite ? openOpportunityOptions(db) : []]);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Notify OS has no email provider yet, so send proposals yourself and record the outcome here.</p>
        {canWrite && deals.length > 0 && <NewProposal opportunities={deals.map((d) => ({ value: d.id, label: `${d.title} (${d.organisation.name})` }))} />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Title</TableHead><TableHead>Deal</TableHead><TableHead>Status</TableHead><TableHead>Updated</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-medium">{row.title}</TableCell>
                <TableCell><Link href={`/sales/opportunities/${row.opportunity.id}`} className="underline-offset-2 hover:underline">{row.opportunity.title}</Link><span className="block text-xs text-muted-foreground">{row.opportunity.organisation.name}</span></TableCell>
                <TableCell><Badge variant="outline">{titleCase(row.status)}</Badge></TableCell>
                <TableCell>{formatDate(row.updatedAt)}</TableCell>
                <TableCell>{canWrite && <StatusButtons url={`/api/v1/proposals/${row.id}`} status={row.status} />}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={5}>No proposals yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

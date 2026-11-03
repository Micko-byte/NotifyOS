import Link from "next/link";
import { listActivities } from "@services/crm";
import { hasPermission } from "@services/rbac";
import { EmptyRow, Pager } from "@/components/list-controls";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { CompleteActivity } from "../crm-forms";

export default async function ActivitiesPage({ searchParams }: { searchParams: Promise<{ open?: string; page?: string }> }) {
  const user = await requireUser("crm.read");
  const params = await searchParams;
  const open = params.open === "1";
  const { items, total, page, pageSize } = await listActivities(db, { open, page: Number.parseInt(params.page ?? "1", 10) || 1 });
  const canWrite = hasPermission(user, "crm.write");
  const canSeeDeals = hasPermission(user, "sales.read");

  return (
    <>
      <div className="mb-4 flex gap-2">
        <Button variant={open ? "outline" : "default"} size="sm" asChild><Link href="/crm/activities">All</Link></Button>
        <Button variant={open ? "default" : "outline"} size="sm" asChild><Link href="/crm/activities?open=1">Open follow-ups</Link></Button>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow><TableHead>Activity</TableHead><TableHead>Linked to</TableHead><TableHead>Due</TableHead><TableHead>By</TableHead><TableHead /></TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <span className="font-medium">{titleCase(row.type)}: {row.subject}</span>
                  {row.body && <span className="block max-w-md truncate text-xs text-muted-foreground">{row.body}</span>}
                </TableCell>
                <TableCell>
                  {row.organisation && <Link href={`/crm/organisations/${row.organisation.id}`} className="block underline-offset-2 hover:underline">{row.organisation.name}</Link>}
                  {row.lead && !row.organisation && <span className="block">{row.lead.name}</span>}
                  {row.opportunity && canSeeDeals && <Link href={`/sales/opportunities/${row.opportunity.id}`} className="block text-xs underline-offset-2 hover:underline">{row.opportunity.title}</Link>}
                </TableCell>
                <TableCell>{row.dueAt ? formatDate(row.dueAt) : ""}{row.completedAt ? " (done)" : ""}</TableCell>
                <TableCell>{row.createdBy.name ?? row.createdBy.email}</TableCell>
                <TableCell>{canWrite && row.dueAt && <CompleteActivity id={row.id} completed={!!row.completedAt} />}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={5}>{open ? "No open follow-ups." : "Nothing logged yet. Log activity from an organisation or deal."}</EmptyRow>}
          </TableBody>
        </Table>
      </div>
      <Pager basePath="/crm/activities" page={page} pageSize={pageSize} total={total} />
    </>
  );
}

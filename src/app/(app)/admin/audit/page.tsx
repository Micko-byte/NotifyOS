import Link from "next/link";
import { listAuditLogs } from "@services/identity";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

const PAGE_SIZE = 50;

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; page?: string }> }) {
  await requireUser("audit.read");
  const params = await searchParams;
  const action = params.action?.trim().slice(0, 64) || undefined;
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const rows = await listAuditLogs(db, { take: PAGE_SIZE + 1, skip: (page - 1) * PAGE_SIZE, action });
  const hasMore = rows.length > PAGE_SIZE;
  const link = (target: number) => `/admin/audit?${new URLSearchParams({ ...(action ? { action } : {}), page: String(target) })}`;

  return (
    <section>
      <PageHeader title="Audit Logs" description="Who did what, and when. Newest first." />
      <form className="mb-4 flex max-w-md gap-2">
        <Input name="action" defaultValue={action} placeholder="Exact action, such as auth.login" aria-label="Filter by action" />
        <Button type="submit" variant="outline">Filter</Button>
      </form>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, PAGE_SIZE).map((row) => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-nowrap">{row.createdAt.toISOString().replace("T", " ").slice(0, 19)} UTC</TableCell>
                <TableCell>{row.actor?.email ?? "System"}</TableCell>
                <TableCell><Badge variant="outline">{row.action}</Badge></TableCell>
                <TableCell>{row.entity}</TableCell>
                <TableCell className="max-w-xs truncate font-mono text-xs" title={row.meta ? JSON.stringify(row.meta) : undefined}>{row.meta ? JSON.stringify(row.meta) : ""}</TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No matching entries.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
      <div className="mt-4 flex gap-2">
        {page > 1 && <Button variant="outline" asChild><Link href={link(page - 1)}>Newer</Link></Button>}
        {hasMore && <Button variant="outline" asChild><Link href={link(page + 1)}>Older</Link></Button>}
      </div>
    </section>
  );
}

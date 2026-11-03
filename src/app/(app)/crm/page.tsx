import Link from "next/link";
import { listOrganisations } from "@services/crm";
import { hasPermission } from "@services/rbac";
import { EmptyRow, Pager, SearchForm } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewOrganisation } from "./crm-forms";

export default async function OrganisationsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await requireUser("crm.read");
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 100) || undefined;
  const { items, total, page, pageSize } = await listOrganisations(db, { q, page: Number.parseInt(params.page ?? "1", 10) || 1 });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchForm q={q} placeholder="Search organisations" />
        {hasPermission(user, "crm.write") && <NewOrganisation />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow><TableHead>Name</TableHead><TableHead>Industry</TableHead><TableHead>Contacts</TableHead><TableHead>Deals</TableHead><TableHead>Status</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id} data-testid={`organisation-${row.name}`}>
                <TableCell>
                  <Link href={`/crm/organisations/${row.id}`} className="font-medium underline-offset-2 hover:underline">{row.name}</Link>
                  {row.domain && <span className="block text-xs text-muted-foreground">{row.domain}</span>}
                </TableCell>
                <TableCell>{row.industry}</TableCell>
                <TableCell>{row._count.contacts}</TableCell>
                <TableCell>{row._count.opportunities}</TableCell>
                <TableCell>{row.isClient ? <Badge>Client</Badge> : <Badge variant="outline">Prospect</Badge>}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={5}>{q ? "No organisations match that search." : "No organisations yet."}</EmptyRow>}
          </TableBody>
        </Table>
      </div>
      <Pager basePath="/crm" q={q} page={page} pageSize={pageSize} total={total} />
    </>
  );
}

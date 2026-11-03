import Link from "next/link";
import { listContacts, organisationOptions } from "@services/crm";
import { hasPermission } from "@services/rbac";
import { EmptyRow, Pager, SearchForm } from "@/components/list-controls";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewContact } from "../crm-forms";

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await requireUser("crm.read");
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 100) || undefined;
  const { items, total, page, pageSize } = await listContacts(db, { q, page: Number.parseInt(params.page ?? "1", 10) || 1 });
  const canWrite = hasPermission(user, "crm.write");
  const organisations = canWrite ? await organisationOptions(db) : [];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchForm q={q} placeholder="Search contacts" />
        {canWrite && <NewContact organisations={organisations.map((o) => ({ value: o.id, label: o.name }))} />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow><TableHead>Name</TableHead><TableHead>Organisation</TableHead><TableHead>Email</TableHead><TableHead>Phone</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <span className="font-medium">{row.name}</span>
                  {row.jobTitle && <span className="block text-xs text-muted-foreground">{row.jobTitle}</span>}
                </TableCell>
                <TableCell><Link href={`/crm/organisations/${row.organisation.id}`} className="underline-offset-2 hover:underline">{row.organisation.name}</Link></TableCell>
                <TableCell>{row.email}</TableCell>
                <TableCell>{row.phone}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={4}>{q ? "No contacts match that search." : "No contacts yet."}</EmptyRow>}
          </TableBody>
        </Table>
      </div>
      <Pager basePath="/crm/contacts" q={q} page={page} pageSize={pageSize} total={total} />
    </>
  );
}

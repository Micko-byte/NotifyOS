import Link from "next/link";
import { listLeads, organisationOptions } from "@services/crm";
import { hasPermission } from "@services/rbac";
import { EmptyRow, Pager, SearchForm } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { ConvertLead, LeadStatusSelect, NewLead } from "../crm-forms";

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await requireUser("crm.read");
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 100) || undefined;
  const { items, total, page, pageSize } = await listLeads(db, { q, page: Number.parseInt(params.page ?? "1", 10) || 1 });
  const canWrite = hasPermission(user, "crm.write");
  const canConvert = canWrite && hasPermission(user, "sales.write");
  const canSeeDeals = hasPermission(user, "sales.read");
  const [organisations, currencies] = canConvert
    ? await Promise.all([organisationOptions(db), db.currency.findMany({ orderBy: { code: "asc" } })])
    : [[], []];
  const campaigns = canWrite ? await db.campaign.findMany({ where: { status: { in: ["PLANNED", "ACTIVE"] } }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
  const organisationChoices = organisations.map((o) => ({ value: o.id, label: o.name }));
  // KES first: it is the default currency.
  const currencyCodes = currencies.map((c) => c.code).sort((a, b) => (a === "KES" ? -1 : b === "KES" ? 1 : a.localeCompare(b)));

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchForm q={q} placeholder="Search leads" />
        {canWrite && <NewLead campaigns={campaigns.map((c) => ({ value: c.id, label: c.name }))} />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow><TableHead>Name</TableHead><TableHead>Company</TableHead><TableHead>Source</TableHead><TableHead>Status</TableHead><TableHead>Actions</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id} data-testid={`lead-${row.name}`}>
                <TableCell>
                  <span className="font-medium">{row.name}</span>
                  <span className="block text-xs text-muted-foreground">{[row.email, row.phone].filter(Boolean).join(" · ")}</span>
                </TableCell>
                <TableCell>{row.company}</TableCell>
                <TableCell>{row.source}</TableCell>
                <TableCell>
                  {row.status === "CONVERTED" || !canWrite
                    ? <Badge variant={row.status === "CONVERTED" ? "default" : "outline"}>{titleCase(row.status)}</Badge>
                    : <LeadStatusSelect id={row.id} status={row.status} />}
                </TableCell>
                <TableCell>
                  {canConvert && !["CONVERTED", "DISQUALIFIED"].includes(row.status) && (
                    <ConvertLead lead={{ id: row.id, name: row.name, company: row.company }} organisations={organisationChoices} currencies={currencyCodes} />
                  )}
                  {row.convertedOpportunityId && canSeeDeals && <Link href={`/sales/opportunities/${row.convertedOpportunityId}`} className="text-sm underline-offset-2 hover:underline">View deal</Link>}
                </TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={5}>{q ? "No leads match that search." : "No leads yet."}</EmptyRow>}
          </TableBody>
        </Table>
      </div>
      <Pager basePath="/crm/leads" q={q} page={page} pageSize={pageSize} total={total} />
    </>
  );
}

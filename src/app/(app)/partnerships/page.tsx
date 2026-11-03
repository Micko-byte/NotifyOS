import Link from "next/link";
import { listPartners } from "@services/partnerships";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewPartner } from "./partner-forms";

export default async function PartnersPage() {
  const user = await requireUser("partnerships.read");
  const partners = await listPartners(db);
  const now = new Date();
  return (
    <section>
      <PageHeader title="Partnerships" description="Manage partners, agreements and follow-ups.">
        {hasPermission(user, "partnerships.write") && <NewPartner />}
      </PageHeader>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead>Type</TableHead><TableHead>Contact</TableHead><TableHead>Next follow-up</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {partners.map((partner) => (
              <TableRow key={partner.id} data-testid={`partner-${partner.name}`}>
                <TableCell><Link href={`/partnerships/${partner.id}`} className="font-medium underline-offset-2 hover:underline">{partner.name}</Link></TableCell>
                <TableCell>{partner.type}</TableCell>
                <TableCell>{partner.contactName}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatDate(partner.nextFollowUpAt)}
                  {partner.nextFollowUpAt && partner.nextFollowUpAt < now && <Badge variant="destructive" className="ml-2">Overdue</Badge>}
                </TableCell>
                <TableCell><Badge variant="outline">{titleCase(partner.status)}</Badge></TableCell>
              </TableRow>
            ))}
            {partners.length === 0 && <EmptyRow colSpan={5}>No partners yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { getPartner } from "@services/partnerships";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatRate, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AddAgreement, AddNote, EditPartner } from "../partner-forms";

export default async function PartnerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("partnerships.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const partner = toClient(await getPartner(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }));
  const canWrite = hasPermission(user, "partnerships.write");
  const today = formatDate(new Date());
  return (
    <section className="space-y-4">
      <PageHeader title={partner.name} description={[partner.type, partner.contactName, partner.email, partner.phone, partner.website].filter(Boolean).join(" · ")}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{titleCase(partner.status)}</Badge>
          {canWrite && <EditPartner partner={partner} />}
          {canWrite && <ActionButton url={`/api/v1/partners/${partner.id}`} method="DELETE" label="Archive" confirm="Archive this partner?" redirectTo="/partnerships" />}
        </div>
      </PageHeader>
      <p className="text-sm" data-testid="next-follow-up">
        Next follow-up: {partner.nextFollowUpAt ? formatDate(partner.nextFollowUpAt) : "not set"}
        {partner.nextFollowUpAt && formatDate(partner.nextFollowUpAt) < today && <Badge variant="destructive" className="ml-2">Overdue</Badge>}
      </p>
      {partner.notes && <p className="text-sm whitespace-pre-wrap">{partner.notes}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between"><CardTitle>Agreements</CardTitle>{canWrite && <AddAgreement partnerId={partner.id} />}</CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {partner.agreements.map((agreement) => (
                <li key={agreement.id} className="py-2">
                  <span className="font-medium">{agreement.title}</span>
                  {agreement.endDate && formatDate(agreement.endDate) < today && <Badge variant="destructive" className="ml-2">Expired</Badge>}
                  <span className="block text-xs text-muted-foreground">
                    {[agreement.startDate && `From ${formatDate(agreement.startDate)}`, agreement.endDate && `to ${formatDate(agreement.endDate)}`, agreement.commissionRate && `${formatRate(agreement.commissionRate)} commission`].filter(Boolean).join(" ")}
                  </span>
                  {agreement.terms && <span className="block whitespace-pre-wrap">{agreement.terms}</span>}
                </li>
              ))}
              {partner.agreements.length === 0 && <li className="py-2 text-muted-foreground">No agreements yet.</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between"><CardTitle>Notes</CardTitle>{canWrite && <AddNote partnerId={partner.id} />}</CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {partner.notesLog.map((note) => (
                <li key={note.id} className="py-2">
                  <span className="block whitespace-pre-wrap">{note.body}</span>
                  <span className="block text-xs text-muted-foreground">{note.createdBy.name ?? note.createdBy.email} · {formatDate(note.createdAt)}</span>
                </li>
              ))}
              {partner.notesLog.length === 0 && <li className="py-2 text-muted-foreground">No notes yet.</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}

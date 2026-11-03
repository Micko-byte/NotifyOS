import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrganisation } from "@services/crm";
import { AppError } from "@services/errors";
import { hasPermission } from "@services/rbac";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { ArchiveOrganisation, EditOrganisation, NewActivity, NewContact } from "../../crm-forms";

export default async function OrganisationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("crm.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const organisation = await getOrganisation(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const plain = toClient(organisation);
  const canWrite = hasPermission(user, "crm.write");
  const canSeeDeals = hasPermission(user, "sales.read");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            {plain.name}
            {plain.isClient ? <Badge>Client</Badge> : <Badge variant="outline">Prospect</Badge>}
          </h2>
          <p className="text-sm text-muted-foreground">
            {[plain.domain, plain.phone, plain.industry].filter(Boolean).join(" · ")}
            {plain.clientSince && ` · Client since ${formatDate(plain.clientSince)}`}
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <EditOrganisation organisation={plain} />
            <ArchiveOrganisation id={plain.id} />
          </div>
        )}
      </div>
      {plain.notes && <p className="text-sm whitespace-pre-wrap">{plain.notes}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Contacts</CardTitle>
            {canWrite && <NewContact organisationId={plain.id} />}
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {plain.contacts.map((contact) => (
                <li key={contact.id} className="py-2">
                  <span className="font-medium">{contact.name}</span>
                  <span className="block text-xs text-muted-foreground">{[contact.jobTitle, contact.email, contact.phone].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
              {plain.contacts.length === 0 && <li className="py-2 text-muted-foreground">No contacts yet.</li>}
            </ul>
          </CardContent>
        </Card>

        {canSeeDeals && (
          <Card>
            <CardHeader><CardTitle>Deals</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {plain.opportunities.map((deal) => (
                  <li key={deal.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Link href={`/sales/opportunities/${deal.id}`} className="font-medium underline-offset-2 hover:underline">{deal.title}</Link>
                    <span className="text-muted-foreground">{formatMoney(deal.value, deal.currency)} · {titleCase(deal.stage)}</span>
                  </li>
                ))}
                {plain.opportunities.length === 0 && <li className="py-2 text-muted-foreground">No deals yet.</li>}
              </ul>
            </CardContent>
          </Card>
        )}

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Activity</CardTitle>
            {canWrite && <NewActivity link={{ organisationId: plain.id }} />}
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {plain.activities.map((activity) => (
                <li key={activity.id} className="py-2">
                  <span className="font-medium">{titleCase(activity.type)}: {activity.subject}</span>
                  {activity.body && <span className="block whitespace-pre-wrap">{activity.body}</span>}
                  <span className="block text-xs text-muted-foreground">{activity.createdBy.name ?? activity.createdBy.email} · {formatDate(activity.createdAt)}</span>
                </li>
              ))}
              {plain.activities.length === 0 && <li className="py-2 text-muted-foreground">Nothing logged yet.</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

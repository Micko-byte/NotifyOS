import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { hasPermission } from "@services/rbac";
import { getOpportunity, salesReferenceData } from "@services/sales";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewActivity } from "../../../crm/crm-forms";
import { EditOpportunity, NewProposal, NewQuotation, StatusButtons } from "../../sales-forms";

export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("sales.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const deal = toClient(await getOpportunity(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }));
  const canWrite = hasPermission(user, "sales.write");
  const open = deal.stage !== "WON" && deal.stage !== "LOST";
  const reference = canWrite && open ? await salesReferenceData(db) : null;
  const currencies = reference?.currencies.map((c) => c.code) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">{deal.title} <Badge variant={deal.stage === "WON" ? "default" : deal.stage === "LOST" ? "destructive" : "outline"}>{titleCase(deal.stage)}</Badge></h2>
          <p className="text-sm text-muted-foreground">
            {hasPermission(user, "crm.read") ? <Link href={`/crm/organisations/${deal.organisation.id}`} className="underline-offset-2 hover:underline">{deal.organisation.name}</Link> : deal.organisation.name}
            {deal.contact && ` · ${deal.contact.name}`}
          </p>
        </div>
        {reference && <EditOpportunity deal={deal} currencies={currencies} />}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader><CardTitle className="text-sm font-medium text-muted-foreground">Value, excluding tax</CardTitle><p className="text-xl font-semibold">{formatMoney(deal.value, deal.currency)}</p></CardHeader></Card>
        <Card><CardHeader><CardTitle className="text-sm font-medium text-muted-foreground">Probability</CardTitle><p className="text-xl font-semibold">{deal.probability}%</p></CardHeader></Card>
        <Card><CardHeader><CardTitle className="text-sm font-medium text-muted-foreground">Expected close</CardTitle><p className="text-xl font-semibold">{formatDate(deal.expectedCloseDate) || "Not set"}</p></CardHeader></Card>
      </div>

      {deal.lostReason && <p className="rounded-md border p-3 text-sm"><span className="font-medium">Lost because:</span> {deal.lostReason}</p>}

      {deal.stage === "WON" && (
        <Card data-testid="won-results">
          <CardHeader><CardTitle>Created when this deal was won</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>Client: {deal.organisation.name} {deal.organisation.isClient && <Badge>Client</Badge>}</p>
            {deal.project && <p>Project: {deal.project.name} <Badge variant="outline">{titleCase(deal.project.status)}</Badge></p>}
            {deal.invoice && (
              <p>
                Invoice: {hasPermission(user, "finance.read") ? <Link href={`/finance/invoices/${deal.invoice.id}`} className="underline underline-offset-2">{deal.invoice.number}</Link> : deal.invoice.number} · {formatMoney(deal.invoice.total, deal.invoice.currency)} including tax{" "}
                <Badge variant={deal.invoice.status === "ISSUED" ? "default" : "outline"}>{titleCase(deal.invoice.status)}</Badge>
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Quotations</CardTitle>
            {reference && <NewQuotation opportunityId={deal.id} currencies={currencies} taxRates={reference.taxRates} />}
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {deal.quotations.map((quotation) => (
                <li key={quotation.id} className="py-2">
                  <span className="font-medium">{quotation.number}</span> · {formatMoney(quotation.total, quotation.currency)} <Badge variant="outline">{titleCase(quotation.status)}</Badge>
                  {canWrite && open && <div className="mt-1"><StatusButtons url={`/api/v1/quotations/${quotation.id}`} status={quotation.status} canDelete /></div>}
                </li>
              ))}
              {deal.quotations.length === 0 && <li className="py-2 text-muted-foreground">No quotations yet.</li>}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Proposals</CardTitle>
            {reference && <NewProposal opportunityId={deal.id} />}
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {deal.proposals.map((proposal) => (
                <li key={proposal.id} className="py-2">
                  <span className="font-medium">{proposal.title}</span> <Badge variant="outline">{titleCase(proposal.status)}</Badge>
                  {canWrite && open && <div className="mt-1"><StatusButtons url={`/api/v1/proposals/${proposal.id}`} status={proposal.status} /></div>}
                </li>
              ))}
              {deal.proposals.length === 0 && <li className="py-2 text-muted-foreground">No proposals yet.</li>}
            </ul>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Activity</CardTitle>
            {hasPermission(user, "crm.write") && <NewActivity link={{ opportunityId: deal.id, organisationId: deal.organisation.id }} />}
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {deal.activities.map((activity) => (
                <li key={activity.id} className="py-2">
                  <span className="font-medium">{titleCase(activity.type)}: {activity.subject}</span>
                  {activity.body && <span className="block whitespace-pre-wrap">{activity.body}</span>}
                  <span className="block text-xs text-muted-foreground">{activity.createdBy.name ?? activity.createdBy.email} · {formatDate(activity.createdAt)}</span>
                </li>
              ))}
              {deal.activities.length === 0 && <li className="py-2 text-muted-foreground">Nothing logged yet.</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

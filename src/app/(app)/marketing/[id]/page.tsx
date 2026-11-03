import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { getCampaign } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { EditCampaign, EditContent, NewContent } from "../marketing-forms";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("marketing.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const campaign = toClient(await getCampaign(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }));
  const canWrite = hasPermission(user, "marketing.write");
  const { results } = campaign;
  const kes = (amount: string) => formatMoney(amount, "KES");
  const stats: [string, string][] = [
    [`Leads${campaign.leadTarget ? ` of ${campaign.leadTarget}` : ""}`, String(results.leads)],
    ["Converted to deals", String(results.converted)],
    ["Won in KES", kes(results.wonValueKes)],
    [`Spend, posted${campaign.budget ? ` of ${kes(campaign.budget)}` : ""}`, kes(results.spend)],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">{campaign.name} <Badge variant="outline">{titleCase(campaign.status)}</Badge></h2>
          <p className="text-sm text-muted-foreground">{[campaign.channel, formatDate(campaign.startDate), formatDate(campaign.endDate)].filter(Boolean).join(" · ")}</p>
          {campaign.goal && <p className="mt-1 text-sm">{campaign.goal}</p>}
        </div>
        {canWrite && <EditCampaign campaign={campaign} />}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(([label, value]) => <Card key={label}><CardHeader><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle><p className="text-lg font-semibold" data-testid={`campaign-${label.split(" ")[0]}`}>{value}</p></CardHeader></Card>)}
      </div>
      {results.wonOtherCurrency > 0 && <p className="text-sm text-muted-foreground">{results.wonOtherCurrency} won deal(s) in other currencies are counted but not included in the KES figure.</p>}
      <p className="text-xs text-muted-foreground">Leads count when a lead is tagged with this campaign. Spend counts expenses tagged with it and posted to the ledger, excluding tax.</p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between"><CardTitle>Content</CardTitle>{canWrite && <NewContent campaignId={campaign.id} />}</CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {campaign.content.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{item.title} <Badge variant="outline">{titleCase(item.status)}</Badge><span className="block text-xs text-muted-foreground">{formatDate(item.publishDate)}</span></span>
                  {canWrite && <EditContent item={item} />}
                </li>
              ))}
              {campaign.content.length === 0 && <li className="py-2 text-muted-foreground">No content planned.</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Leads</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {campaign.leads.map((lead) => <li key={lead.id} className="py-2">{lead.name}{lead.company ? ` · ${lead.company}` : ""} <Badge variant="outline">{titleCase(lead.status)}</Badge></li>)}
              {campaign.leads.length === 0 && <li className="py-2 text-muted-foreground">No leads tagged with this campaign yet. Choose it when you create a lead.</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

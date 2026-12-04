import Link from "next/link";
import { listTaxRates, paymentTermsDays } from "@services/finance";
import { DEFAULT_CURRENCY } from "@services/reference-data";
import { getCompanyDetails, getRetentionPolicy } from "@services/settings";
import { PageHeader } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { EditCompanyDetails, EditRetention } from "./settings-forms";

function Row({ label, value, testId }: { label: string; value: string | null; testId?: string }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="text-xs text-muted-foreground sm:text-sm">{label}</dt>
      <dd className={`text-sm break-words whitespace-pre-line sm:text-right ${value ? "" : "text-muted-foreground"}`} data-testid={testId}>{value ?? "Not set"}</dd>
    </div>
  );
}

const keep = (days: number | null) => (days === null ? "Keep forever" : `${days} days`);

export default async function SystemSettingsPage() {
  await requireUser("settings.manage");
  const [company, retention, taxRates, terms] = await Promise.all([getCompanyDetails(db), getRetentionPolicy(db), listTaxRates(db), paymentTermsDays(db)]);
  const defaultTax = taxRates.find((rate) => rate.isDefault && rate.active);
  return (
    <section>
      <PageHeader title="System Settings" description="Company-wide configuration. Every change is recorded in the audit log." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="lg:row-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div className="space-y-1.5">
              <CardTitle>Company details</CardTitle>
              <CardDescription>The registered company behind Notify OS.</CardDescription>
            </div>
            <EditCompanyDetails company={company} />
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Row label="Legal name" value={company.legalName} testId="company-legalName" />
              <Row label="Trading name" value={company.tradingName} />
              <Row label="KRA PIN" value={company.kraPin} testId="company-kraPin" />
              <Row label="Registration number" value={company.registrationNumber} />
              <Row label="Email" value={company.email} />
              <Row label="Phone" value={company.phone} />
              <Row label="Address" value={company.address} />
              <Row label="Website" value={company.website} />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div className="space-y-1.5">
              <CardTitle>Currency and tax</CardTitle>
              <CardDescription>Managed in Finance, by people who can approve there.</CardDescription>
            </div>
            <Button asChild variant="outline"><Link href="/finance/settings">Open</Link></Button>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Row label="Base currency" value={`${DEFAULT_CURRENCY}, fixed. The ledger is kept in it.`} />
              <Row label="Default tax rate" value={defaultTax ? (defaultTax.name.includes("%") ? defaultTax.name : `${defaultTax.name}, ${formatRate(defaultTax.rate.toString())}`) : null} testId="default-tax" />
              <Row label="Payment terms" value={`${terms} days`} />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div className="space-y-1.5">
              <CardTitle>Data retention</CardTitle>
              <CardDescription>Clears old day-to-day records each night. Nothing is removed until you set a period.</CardDescription>
            </div>
            <EditRetention policy={retention} />
          </CardHeader>
          <CardContent className="space-y-3">
            <dl className="divide-y">
              <Row label="Read notifications" value={keep(retention.readNotificationsDays)} testId="retention-readNotificationsDays" />
              <Row label="Sekani conversation text" value={keep(retention.agentConversationDays)} testId="retention-agentConversationDays" />
              <Row label="Successful background jobs" value={keep(retention.finishedWorkflowRunsDays)} testId="retention-finishedWorkflowRunsDays" />
            </dl>
            <p className="text-xs text-muted-foreground">
              Always kept: journals, invoices, payments, expenses, documents, HR records, approvals, the audit log and payment receipts.
              Sekani keeps token and cost figures after its text is cleared, so usage reports stay complete.
            </p>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}

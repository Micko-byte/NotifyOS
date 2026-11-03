import { listExchangeRates, listTaxRates, paymentTermsDays } from "@services/finance";
import { listPeriods } from "@services/ledger";
import { activeUserOptions, listCostRates } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, formatRate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { EditTaxRate, NewTaxRate, PaymentTerms, PeriodLock, SetCostRate, SetExchangeRate } from "../finance-forms";

export default async function FinanceSettingsPage() {
  const user = await requireUser("finance.read");
  const canApprove = hasPermission(user, "finance.approve");
  const canWrite = hasPermission(user, "finance.write");
  const [periods, taxRates, rates, terms, currencies] = await Promise.all([listPeriods(db), listTaxRates(db), listExchangeRates(db), paymentTermsDays(db), db.currency.findMany()]);
  const [costRates, users] = canWrite ? await Promise.all([listCostRates(db), activeUserOptions(db)]) : [[], []];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Exchange rates</CardTitle>
          {canWrite && <SetExchangeRate currencies={currencies.map((c) => c.code)} />}
        </CardHeader>
        <CardContent>
          <p className="mb-2 text-sm text-muted-foreground">KES per unit, entered by hand. Documents in another currency cannot post without a rate.</p>
          <Table>
            <TableHeader><TableRow><TableHead>Currency</TableHead><TableHead>From</TableHead><TableHead className="text-right">Rate</TableHead></TableRow></TableHeader>
            <TableBody>
              {rates.map((rate) => <TableRow key={rate.id}><TableCell>{rate.currency}</TableCell><TableCell>{formatDate(rate.effectiveDate)}</TableCell><TableCell className="text-right">{rate.rate.toString()}</TableCell></TableRow>)}
              {rates.length === 0 && <EmptyRow colSpan={3}>No rates yet.</EmptyRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Tax rates</CardTitle>
          {canApprove && <NewTaxRate />}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead className="text-right">Rate</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {taxRates.map((rate) => (
                <TableRow key={rate.code}>
                  <TableCell>{rate.code} {rate.isDefault && <Badge>Default</Badge>}</TableCell>
                  <TableCell>{rate.name}</TableCell>
                  <TableCell className="text-right">{formatRate(rate.rate.toString())}</TableCell>
                  <TableCell className="text-right">{canApprove && <EditTaxRate rate={{ code: rate.code, name: rate.name, rate: rate.rate.toString() }} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Payment terms</CardTitle>
          {canApprove && <PaymentTerms days={terms} />}
        </CardHeader>
        <CardContent><p className="text-sm" data-testid="payment-terms">Invoices are due {terms} days after issue, unless a due date is set on the invoice.</p></CardContent>
      </Card>

      {canWrite && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Hourly cost rates</CardTitle>
            <SetCostRate users={users.map((u) => ({ value: u.id, label: u.name ?? u.email }))} />
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">Used to estimate labour in project profitability. Close to pay, so only people who can post in Finance see them.</p>
            <Table>
              <TableHeader><TableRow><TableHead>Person</TableHead><TableHead>From</TableHead><TableHead className="text-right">Per hour</TableHead></TableRow></TableHeader>
              <TableBody>
                {costRates.map((rate) => <TableRow key={rate.id}><TableCell>{rate.user.name ?? rate.user.email}</TableCell><TableCell>{formatDate(rate.effectiveFrom)}</TableCell><TableCell className="text-right">{formatMoney(rate.hourlyRate.toFixed(2), "KES")}</TableCell></TableRow>)}
                {costRates.length === 0 && <EmptyRow colSpan={3}>No rates yet.</EmptyRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Accounting periods</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-2 text-sm text-muted-foreground">Calendar months, opened the first time something posts to them. Nothing can post to a locked period.</p>
          <Table>
            <TableHeader><TableRow><TableHead>Month</TableHead><TableHead>Status</TableHead><TableHead>Drafts</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {periods.map((period) => (
                <TableRow key={period.id} data-testid={`period-${formatDate(period.startsAt).slice(0, 7)}`}>
                  <TableCell>{formatDate(period.startsAt).slice(0, 7)}</TableCell>
                  <TableCell><Badge variant={period.status === "LOCKED" ? "destructive" : "outline"}>{titleCase(period.status)}</Badge></TableCell>
                  <TableCell>{period._count.entries}</TableCell>
                  <TableCell className="text-right">{canApprove && <PeriodLock id={period.id} locked={period.status === "LOCKED"} />}</TableCell>
                </TableRow>
              ))}
              {periods.length === 0 && <EmptyRow colSpan={4}>No periods yet. One opens when something first posts.</EmptyRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

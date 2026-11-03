import Link from "next/link";
import type { ReactNode } from "react";
import { balanceSheet, cashFlow, profitAndLoss, trialBalanceReport } from "@services/reports";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

const REPORTS = [
  { key: "pnl", label: "Profit & loss" },
  { key: "bs", label: "Balance sheet" },
  { key: "cf", label: "Cash flow" },
  { key: "tb", label: "Trial balance" },
] as const;

const kes = (amount: string) => formatMoney(amount, "KES");

function Rows({ rows }: { rows: { accountId: string; code: string; name: string; amount: string }[] }) {
  return (
    <>
      {rows.map((row) => (
        <TableRow key={row.accountId}>
          <TableCell className="pl-6"><Link href={`/finance/journals?accountId=${row.accountId}`} className="underline-offset-2 hover:underline">{row.code} {row.name}</Link></TableCell>
          <TableCell className="text-right">{kes(row.amount)}</TableCell>
        </TableRow>
      ))}
    </>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <TableRow><TableCell colSpan={2} className="font-semibold">{children}</TableCell></TableRow>;
}

function Total({ label, amount, strong }: { label: string; amount: string; strong?: boolean }) {
  return (
    <TableRow className={strong ? "bg-muted font-semibold" : "font-medium"}>
      <TableCell>{label}</TableCell>
      <TableCell className="text-right" data-testid={`total-${label}`}>{kes(amount)}</TableCell>
    </TableRow>
  );
}

function ReportTable({ children }: { children: ReactNode }) {
  return <div className="max-w-3xl overflow-x-auto rounded-lg border bg-card"><Table><TableBody>{children}</TableBody></Table></div>;
}

function parseDate(value: string | undefined, fallback: Date) {
  const parsed = value ? new Date(value) : fallback;
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ report?: string; from?: string; to?: string }> }) {
  await requireUser("finance.read");
  const params = await searchParams;
  const report = REPORTS.some((r) => r.key === params.report) ? params.report! : "pnl";
  const now = new Date();
  const from = parseDate(params.from, new Date(Date.UTC(now.getUTCFullYear(), 0, 1)));
  const to = parseDate(params.to, now);
  const usesRange = report === "pnl" || report === "cf";
  const query = (key: string) => `/finance?${new URLSearchParams({ report: key, from: formatDate(from), to: formatDate(to) })}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {REPORTS.map((r) => <Button key={r.key} size="sm" variant={r.key === report ? "default" : "outline"} asChild><Link href={query(r.key)}>{r.label}</Link></Button>)}
        </div>
        <form className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="report" value={report} />
          {usesRange && <div className="space-y-1"><Label htmlFor="report-from">From</Label><Input id="report-from" type="date" name="from" defaultValue={formatDate(from)} /></div>}
          <div className="space-y-1"><Label htmlFor="report-to">{usesRange ? "To" : "As at"}</Label><Input id="report-to" type="date" name="to" defaultValue={formatDate(to)} /></div>
          <Button type="submit" variant="outline">Run</Button>
        </form>
      </div>
      <p className="text-sm text-muted-foreground">Calculated live from posted journals only, in KES. Drafts are excluded.</p>

      {report === "pnl" && <Pnl from={from} to={to} />}
      {report === "bs" && <BalanceSheetView to={to} />}
      {report === "cf" && <CashFlowView from={from} to={to} />}
      {report === "tb" && <TrialBalanceView to={to} />}
    </div>
  );
}

async function Pnl({ from, to }: { from: Date; to: Date }) {
  const data = await profitAndLoss(db, { from, to });
  return (
    <ReportTable>
      <Heading>Revenue</Heading>
      <Rows rows={data.revenue.rows} />
      <Total label="Total revenue" amount={data.revenue.total} />
      <Heading>Expenses</Heading>
      <Rows rows={data.expenses.rows} />
      <Total label="Total expenses" amount={data.expenses.total} />
      <Total label="Net profit" amount={data.netProfit} strong />
    </ReportTable>
  );
}

async function BalanceSheetView({ to }: { to: Date }) {
  const data = await balanceSheet(db, { to });
  return (
    <>
      {!data.balanced && <Alert>The balance sheet does not balance. Contact support: this should be impossible.</Alert>}
      <ReportTable>
        <Heading>Assets</Heading>
        <Rows rows={data.assets.rows} />
        <Total label="Total assets" amount={data.assets.total} strong />
        <Heading>Liabilities</Heading>
        <Rows rows={data.liabilities.rows} />
        <Total label="Total liabilities" amount={data.liabilities.total} />
        <Heading>Equity</Heading>
        <Rows rows={data.equity.rows} />
        <TableRow><TableCell className="pl-6">Earnings to date</TableCell><TableCell className="text-right">{kes(data.equity.currentEarnings)}</TableCell></TableRow>
        <Total label="Total equity" amount={data.equity.total} />
        <Total label="Total liabilities and equity" amount={data.totalLiabilitiesAndEquity} strong />
      </ReportTable>
    </>
  );
}

async function CashFlowView({ from, to }: { from: Date; to: Date }) {
  const data = await cashFlow(db, { from, to });
  return (
    <ReportTable>
      <Total label="Opening cash" amount={data.opening} />
      {data.sections.map((section) => (
        <SectionRows key={section.category} title={`${titleCase(section.category)} activities`} rows={section.rows} total={section.total} />
      ))}
      <Total label="Net change in cash" amount={data.netChange} />
      <Total label="Closing cash" amount={data.closing} strong />
    </ReportTable>
  );
}

function SectionRows({ title, rows, total }: { title: string; rows: { accountId: string; code: string; name: string; amount: string }[]; total: string }) {
  return (
    <>
      <Heading>{title}</Heading>
      <Rows rows={rows} />
      <Total label={`Net from ${title.toLowerCase()}`} amount={total} />
    </>
  );
}

async function TrialBalanceView({ to }: { to: Date }) {
  const data = await trialBalanceReport(db, { to });
  return (
    <>
      {!data.balanced && <Alert>The trial balance does not balance. Contact support: this should be impossible.</Alert>}
      <div className="max-w-3xl overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Account</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
          <TableBody>
            {data.rows.map((row) => (
              <TableRow key={row.accountId}>
                <TableCell>{row.code} {row.name}</TableCell>
                <TableCell className="text-right">{row.debit === "0.00" ? "" : kes(row.debit)}</TableCell>
                <TableCell className="text-right">{row.credit === "0.00" ? "" : kes(row.credit)}</TableCell>
              </TableRow>
            ))}
            {data.rows.length === 0 && <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">Nothing has been posted yet.</TableCell></TableRow>}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>Total</TableCell>
              <TableCell className="text-right" data-testid="tb-debit">{kes(data.totalDebit)}</TableCell>
              <TableCell className="text-right" data-testid="tb-credit">{kes(data.totalCredit)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </>
  );
}

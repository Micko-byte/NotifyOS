import Link from "next/link";
import type { ReactNode } from "react";
import { executiveDashboard, type PeriodKey } from "@services/dashboard";
import { PageHeader } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { formatDate, formatMoney } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AgeingChart, CashChart, RevenueExpensesChart } from "./charts";

const PERIODS: { key: PeriodKey; label: string; previous: string }[] = [
  { key: "month", label: "This month", previous: "last month" },
  { key: "quarter", label: "This quarter", previous: "last quarter" },
  { key: "year", label: "This year", previous: "last year" },
  { key: "last12", label: "Last 12 months", previous: "the 12 months before" },
];

const kes = (amount: string) => formatMoney(amount, "KES");

function Stat({ label, value, note, href, testId }: { label: string; value: string; note?: ReactNode; href?: string; testId: string }) {
  const body = (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        <p className="text-xl font-semibold tracking-tight" data-testid={testId}>{value}</p>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </CardHeader>
    </Card>
  );
  return href ? <Link href={href} className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{body}</Link> : body;
}

function Attention({ label, count, href, testId }: { label: string; count: number; href: string; testId: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 py-2 text-sm underline-offset-2 hover:underline">
        {label}
        <span className="font-semibold tabular-nums" data-testid={testId}>{count}</span>
      </Link>
    </li>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const user = await requireUser("dashboard.read");
  const params = await searchParams;
  const period = PERIODS.find((p) => p.key === params.period) ?? PERIODS[2];
  const data = await executiveDashboard(db, user, { period: period.key });
  const { finance, sales, projects, attention } = data;

  return (
    <section className="space-y-6">
      <PageHeader title="Executive Dashboard" description="Company performance, limited to what your role can see." />

      {finance && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Period">
              {PERIODS.map((p) => <Button key={p.key} size="sm" variant={p.key === period.key ? "default" : "outline"} asChild><Link href={`/dashboard?period=${p.key}`} aria-current={p.key === period.key ? "true" : undefined}>{p.label}</Link></Button>)}
            </div>
            <p className="text-xs text-muted-foreground">
              From posted journals only, in KES, {formatDate(finance.period.from)} to {formatDate(finance.period.to)}.
              {finance.draftJournals > 0 && ` ${finance.draftJournals} draft journal${finance.draftJournals === 1 ? " is" : "s are"} not included.`}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Stat testId="stat-revenue" label="Revenue" value={kes(finance.revenue)} note={`${kes(finance.previous.revenue)} ${period.previous}`} href={`/finance?report=pnl&from=${formatDate(finance.period.from)}&to=${formatDate(finance.period.to)}`} />
            <Stat testId="stat-expenses" label="Expenses" value={kes(finance.expenses)} note={`${kes(finance.previous.expenses)} ${period.previous}`} href={`/finance?report=pnl&from=${formatDate(finance.period.from)}&to=${formatDate(finance.period.to)}`} />
            <Stat testId="stat-net" label="Net profit" value={kes(finance.netProfit)} note={`${kes(finance.previous.netProfit)} ${period.previous}`} href={`/finance?report=pnl&from=${formatDate(finance.period.from)}&to=${formatDate(finance.period.to)}`} />
            <Stat testId="stat-cash" label="Cash and bank, today" value={kes(finance.cash)} href="/finance?report=cf" />
            <Stat testId="stat-receivables" label="Clients owe us, today" value={kes(finance.receivables.total)} note={`${kes(finance.receivables.overdueTotal)} overdue`} href="/finance/invoices" />
            <Stat testId="stat-payables" label="We owe suppliers, today" value={kes(finance.payables)} href="/finance/expenses" />
          </div>

          {finance.hasPostedJournals ? (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle>Revenue and expenses by month</CardTitle></CardHeader>
                  <CardContent><RevenueExpensesChart months={finance.months} /></CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Cash at the end of each month</CardTitle></CardHeader>
                  <CardContent><CashChart months={finance.months} /></CardContent>
                </Card>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle>What clients owe, by age</CardTitle></CardHeader>
                  <CardContent>
                    <AgeingChart buckets={finance.receivables.buckets} />
                    {finance.receivables.unallocated !== "0.00" && <p className="mt-2 text-xs text-muted-foreground" data-testid="unallocated">Includes {kes(finance.receivables.unallocated)} from manual journals, not linked to an invoice and not aged here.</p>}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>Largest overdue invoices</CardTitle></CardHeader>
                  <CardContent>
                    <ul className="divide-y text-sm">
                      {finance.receivables.largestOverdue.map((row) => (
                        <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                          <span><Link href={`/finance/invoices/${row.id}`} className="font-medium underline-offset-2 hover:underline">{row.number}</Link><span className="block text-xs text-muted-foreground">{row.client}, {row.daysOverdue} days overdue</span></span>
                          <span className="whitespace-nowrap">{kes(row.amount)}</span>
                        </li>
                      ))}
                      {finance.receivables.largestOverdue.length === 0 && <li className="py-2 text-muted-foreground">Nothing is overdue.</li>}
                    </ul>
                  </CardContent>
                </Card>
              </div>
            </>
          ) : (
            <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground" data-testid="no-journals">
              Nothing has been posted to the ledger yet, so there are no financial charts to show.
            </p>
          )}
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Needs attention</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y" data-testid="attention">
              {attention.approvals !== null && <Attention label="Approvals waiting" count={attention.approvals} href="/approvals" testId="attention-approvals" />}
              {attention.invoicesAwaiting !== null && attention.approvals === null && <Attention label="Invoices awaiting approval" count={attention.invoicesAwaiting} href="/finance/invoices" testId="attention-invoices" />}
              {attention.myTasks !== null && <Attention label="My open tasks" count={attention.myTasks} href="/tasks" testId="attention-tasks" />}
              {projects && <Attention label="Overdue project tasks" count={projects.overdueTasks} href="/projects" testId="attention-overdue-tasks" />}
              {projects && <Attention label="Overdue milestones" count={projects.overdueMilestones} href="/projects" testId="attention-overdue-milestones" />}
              {attention.partnerFollowUps !== null && <Attention label="Overdue partner follow-ups" count={attention.partnerFollowUps} href="/partnerships" testId="attention-partners" />}
              {attention.pendingLeave !== null && <Attention label="Leave requests waiting" count={attention.pendingLeave} href="/people/leave" testId="attention-leave" />}
            </ul>
          </CardContent>
        </Card>

        {sales && (
          <Card className="lg:col-span-2" data-testid="dashboard-sales">
            <CardHeader>
              <CardTitle>Sales this quarter</CardTitle>
              <p className="text-xs text-muted-foreground">From deals, not the ledger: these are estimates, and values exclude tax. Each currency is separate.</p>
            </CardHeader>
            <CardContent className="space-y-4">
              {sales.rows.map((row) => (
                <div key={row.currency}>
                  <dl className="grid gap-3 text-sm sm:grid-cols-3">
                    <div><dt className="text-xs text-muted-foreground">Won</dt><dd className="font-semibold">{formatMoney(row.won, row.currency)}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Open pipeline</dt><dd className="font-semibold">{formatMoney(row.pipeline, row.currency)}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Weighted</dt><dd className="font-semibold">{formatMoney(row.weighted, row.currency)}</dd></div>
                  </dl>
                  {row.target && row.attainmentPercent !== null && (
                    <div className="mt-2">
                      <p className="mb-1 text-xs text-muted-foreground">{row.attainmentPercent}% of the {formatMoney(row.target, row.currency)} target</p>
                      <Progress value={Math.min(row.attainmentPercent, 100)} aria-label={`${row.currency} progress to target`} />
                    </div>
                  )}
                </div>
              ))}
              {sales.rows.length === 0 && <p className="text-sm text-muted-foreground">No deals or targets yet.</p>}
            </CardContent>
          </Card>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {projects && <Stat testId="stat-projects" label="Active projects" value={String(projects.active)} note={`${projects.unassigned} open tasks unassigned`} href="/projects" />}
        {attention.campaigns !== null && <Stat testId="stat-campaigns" label="Active campaigns" value={String(attention.campaigns)} href="/marketing" />}
      </div>
    </section>
  );
}

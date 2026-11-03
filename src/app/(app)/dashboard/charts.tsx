"use client";

import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoney } from "@/lib/format";

/**
 * Numbers here only position marks on screen. Every figure a person reads is the server's exact decimal string, passed
 * through alongside the plotted value and shown by formatMoney.
 */
const plot = (amount: string) => Number(amount);
const kes = (amount: string) => formatMoney(amount, "KES");

function compact(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1];
const monthLong = (month: string) => `${monthLabel(month)} ${month.slice(0, 4)}`;

const axis = { tick: { fontSize: 12, fill: "var(--muted-foreground)" }, axisLine: false, tickLine: false } as const;

function Tip({ title, rows }: { title: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-foreground">{title}</p>
      {rows.map((row) => (
        <p key={row.label} className="flex items-center gap-2 text-muted-foreground">
          {row.color && <span aria-hidden className="size-2 rounded-sm" style={{ background: row.color }} />}
          {row.label}: <span className="ml-auto pl-3 font-medium text-foreground">{row.value}</span>
        </p>
      ))}
    </div>
  );
}

/** Every chart has its numbers as a table too, for screen readers and anyone who prefers one. */
function TableView({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-xs text-muted-foreground">{summary}</summary>
      <div className="mt-2 overflow-x-auto">{children}</div>
    </details>
  );
}

const cell = "py-1 pr-4 text-right whitespace-nowrap";
const head = "py-1 pr-4 text-left font-medium whitespace-nowrap";

export type MonthPoint = { month: string; revenue: string; expenses: string; net: string; closingCash: string };

export function RevenueExpensesChart({ months }: { months: MonthPoint[] }) {
  const data = months.map((m) => ({ ...m, revenuePlot: plot(m.revenue), expensesPlot: plot(m.expenses), label: monthLabel(m.month) }));
  return (
    <figure data-testid="chart-revenue-expenses">
      <ul className="mb-2 flex gap-4 text-xs text-muted-foreground" aria-hidden>
        <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[var(--series-1)]" /> Revenue</li>
        <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[var(--series-2)]" /> Expenses</li>
      </ul>
      <div className="h-64" role="img" aria-label="Monthly revenue and expenses for the last 12 months. The table below has the figures.">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={2} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={10} tickMargin={6} />
            <YAxis {...axis} width={44} tickFormatter={compact} />
            <Tooltip
              cursor={{ fill: "var(--muted)" }}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !point) return null;
                return <Tip title={monthLong(point.month)} rows={[
                  { label: "Revenue", value: kes(point.revenue), color: "var(--series-1)" },
                  { label: "Expenses", value: kes(point.expenses), color: "var(--series-2)" },
                  { label: "Net", value: kes(point.net) },
                ]} />;
              }}
            />
            <Bar dataKey="revenuePlot" name="Revenue" fill="var(--series-1)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="expensesPlot" name="Expenses" fill="var(--series-2)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <TableView summary="Show these figures as a table">
        <table className="w-full text-xs">
          <thead><tr><th className={head}>Month</th><th className={`${head} text-right`}>Revenue</th><th className={`${head} text-right`}>Expenses</th><th className={`${head} text-right`}>Net</th></tr></thead>
          <tbody>{months.map((m) => <tr key={m.month}><td className="py-1 pr-4 whitespace-nowrap">{monthLong(m.month)}</td><td className={cell}>{kes(m.revenue)}</td><td className={cell}>{kes(m.expenses)}</td><td className={cell}>{kes(m.net)}</td></tr>)}</tbody>
        </table>
      </TableView>
    </figure>
  );
}

export function CashChart({ months }: { months: MonthPoint[] }) {
  const data = months.map((m) => ({ ...m, cashPlot: plot(m.closingCash), label: monthLabel(m.month) }));
  return (
    <figure data-testid="chart-cash">
      <div className="h-64" role="img" aria-label="Cash at the end of each of the last 12 months. The table below has the figures.">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={10} tickMargin={6} />
            <YAxis {...axis} width={44} tickFormatter={compact} />
            <Tooltip
              cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !point) return null;
                return <Tip title={monthLong(point.month)} rows={[{ label: "Closing cash", value: kes(point.closingCash), color: "var(--series-1)" }]} />;
              }}
            />
            <Line dataKey="cashPlot" name="Closing cash" stroke="var(--series-1)" strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <TableView summary="Show these figures as a table">
        <table className="w-full text-xs">
          <thead><tr><th className={head}>Month</th><th className={`${head} text-right`}>Closing cash</th></tr></thead>
          <tbody>{months.map((m) => <tr key={m.month}><td className="py-1 pr-4 whitespace-nowrap">{monthLong(m.month)}</td><td className={cell}>{kes(m.closingCash)}</td></tr>)}</tbody>
        </table>
      </TableView>
    </figure>
  );
}

export function AgeingChart({ buckets }: { buckets: { label: string; amount: string; count: number }[] }) {
  const data = buckets.map((b) => ({ ...b, plotAmount: plot(b.amount) }));
  return (
    <figure data-testid="chart-ageing">
      <div className="h-56" role="img" aria-label="What clients owe, grouped by how overdue it is. The table below has the figures.">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16 }}>
            <CartesianGrid horizontal={false} stroke="var(--border)" />
            <XAxis type="number" {...axis} tickFormatter={compact} />
            <YAxis type="category" dataKey="label" {...axis} width={96} interval={0} />
            <Tooltip
              cursor={{ fill: "var(--muted)" }}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as (typeof data)[number] | undefined;
                if (!active || !point) return null;
                return <Tip title={point.label} rows={[{ label: "Owed", value: kes(point.amount), color: "var(--series-1)" }, { label: "Invoices", value: String(point.count) }]} />;
              }}
            />
            <Bar dataKey="plotAmount" name="Owed" fill="var(--series-1)" maxBarSize={24} radius={[0, 4, 4, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <TableView summary="Show these figures as a table">
        <table className="w-full text-xs">
          <thead><tr><th className={head}>Age</th><th className={`${head} text-right`}>Invoices</th><th className={`${head} text-right`}>Owed</th></tr></thead>
          <tbody>{buckets.map((b) => <tr key={b.label}><td className="py-1 pr-4 whitespace-nowrap">{b.label}</td><td className={cell}>{b.count}</td><td className={cell}>{kes(b.amount)}</td></tr>)}</tbody>
        </table>
      </TableView>
    </figure>
  );
}

import { hasPermission } from "@services/rbac";
import { listTargets, salesForecast } from "@services/sales";
import { EmptyRow } from "@/components/list-controls";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { DeleteTarget, NewTarget } from "../sales-forms";

export default async function ForecastPage() {
  const user = await requireUser("sales.read");
  const canWrite = hasPermission(user, "sales.write");
  const [forecast, rawTargets, currencies] = await Promise.all([salesForecast(db), listTargets(db), canWrite ? db.currency.findMany({ orderBy: { code: "asc" } }) : []]);
  const targets = toClient(rawTargets);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        {formatDate(forecast.period.start)} to {formatDate(forecast.period.end)}, calculated from live deals. Weighted means value times probability, and projected means won plus weighted. Deal values exclude tax. Each currency is shown separately until exchange rates arrive in Finance.
      </p>
      {forecast.rows.length === 0 && <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">No open deals, won deals or targets yet.</p>}
      {forecast.rows.map((row) => (
        <Card key={row.currency} data-testid={`forecast-${row.currency}`}>
          <CardHeader><CardTitle>{row.currency}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 sm:grid-cols-4">
              <div><dt className="text-xs text-muted-foreground">Won this period</dt><dd className="font-semibold">{formatMoney(row.won, row.currency)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Open pipeline</dt><dd className="font-semibold">{formatMoney(row.pipeline, row.currency)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Weighted</dt><dd className="font-semibold">{formatMoney(row.weighted, row.currency)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Projected</dt><dd className="font-semibold">{formatMoney(row.projected, row.currency)}</dd></div>
            </dl>
            {row.target && row.attainmentPercent !== null && (
              <div>
                <p className="mb-1 text-sm">{row.attainmentPercent}% of the {formatMoney(row.target, row.currency)} target</p>
                <Progress value={Math.min(row.attainmentPercent, 100)} aria-label={`${row.currency} progress to target`} />
              </div>
            )}
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Stage</TableHead><TableHead>Deals</TableHead><TableHead>Value</TableHead><TableHead>Weighted</TableHead></TableRow></TableHeader>
                <TableBody>
                  {row.stages.map((stage) => (
                    <TableRow key={stage.stage}>
                      <TableCell>{titleCase(stage.stage)}</TableCell>
                      <TableCell>{stage.count}</TableCell>
                      <TableCell>{formatMoney(stage.value, row.currency)}</TableCell>
                      <TableCell>{formatMoney(stage.weighted, row.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ))}

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Targets</h2>
          {canWrite && <NewTarget currencies={currencies.map((c) => c.code)} />}
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Period</TableHead><TableHead>Amount</TableHead><TableHead>For</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {targets.map((target) => (
                <TableRow key={target.id}>
                  <TableCell className="font-medium">{target.name}</TableCell>
                  <TableCell>{formatDate(target.periodStart)} to {formatDate(target.periodEnd)}</TableCell>
                  <TableCell>{formatMoney(target.amount, target.currency)}</TableCell>
                  <TableCell>{target.owner ? target.owner.name ?? target.owner.email : titleCase("COMPANY")}</TableCell>
                  <TableCell>{canWrite && <DeleteTarget id={target.id} />}</TableCell>
                </TableRow>
              ))}
              {targets.length === 0 && <EmptyRow colSpan={5}>No targets yet.</EmptyRow>}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

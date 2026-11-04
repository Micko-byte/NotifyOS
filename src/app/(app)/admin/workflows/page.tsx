import Link from "next/link";
import { listWorkflowRuns, workflowOverview } from "@services/workflows";
import { ActionButton } from "@/components/action-button";
import { Alert, PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

const STATUSES = ["QUEUED", "DISPATCHED", "RUNNING", "RETRYING", "SUCCEEDED", "DEAD"] as const;
const LABELS: Record<(typeof STATUSES)[number], string> = { QUEUED: "Waiting", DISPATCHED: "In the queue", RUNNING: "Running", RETRYING: "Will retry", SUCCEEDED: "Succeeded", DEAD: "Failed" };

export default async function WorkflowsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireUser("workflows.manage");
  const requested = (await searchParams).status;
  const status = STATUSES.find((item) => item === requested);
  const [overview, runs] = await Promise.all([workflowOverview(db), listWorkflowRuns(db, { status })]);
  return (
    <section className="space-y-4">
      <PageHeader title="Workflows" description="New leads, won deals, overdue invoices, deadlines, campaigns, partner follow-ups and the weekly report. Each run retries by itself, and failed runs can be retried from here." />

      {!overview.worker.running && (
        <div data-testid="worker-stopped">
          <Alert>
            The worker is not running, so nothing here will progress. Work is being saved and will run once it starts: set REDIS_URL and run <code>npm run worker</code>.
            {!overview.redisConfigured && " REDIS_URL is not set on this server."}
            {overview.worker.lastSeen && ` It was last seen on ${formatDate(overview.worker.lastSeen)}.`}
          </Alert>
        </div>
      )}
      {overview.worker.running && <p className="text-sm text-muted-foreground" data-testid="worker-running">The worker is running.</p>}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
        <Button size="sm" variant={status ? "outline" : "default"} asChild><Link href="/admin/workflows">All</Link></Button>
        {STATUSES.map((item) => (
          <Button key={item} size="sm" variant={status === item ? "default" : "outline"} asChild>
            <Link href={`/admin/workflows?status=${item}`}>{LABELS[item]} ({overview.counts[item] ?? 0})</Link>
          </Button>
        ))}
      </div>

      <Card>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-2 pr-4 font-medium">Workflow</th><th className="py-2 pr-4 font-medium">Status</th><th className="py-2 pr-4 font-medium">Attempts</th><th className="py-2 pr-4 font-medium">Created</th><th className="py-2 pr-4 font-medium">Problem</th><th /></tr></thead>
            <tbody className="divide-y">
              {runs.map((run) => (
                <tr key={run.id} data-testid="workflow-run" data-type={run.type} data-status={run.status}>
                  <td className="py-2 pr-4 font-medium whitespace-nowrap">{run.label}</td>
                  <td className="py-2 pr-4"><Badge variant={run.status === "DEAD" ? "destructive" : run.status === "SUCCEEDED" ? "secondary" : "outline"}>{LABELS[run.status]}</Badge></td>
                  <td className="py-2 pr-4 tabular-nums">{run.attempts} of {run.maxAttempts}</td>
                  <td className="py-2 pr-4 whitespace-nowrap">{formatDate(run.createdAt)}</td>
                  <td className="max-w-xs py-2 pr-4 break-words text-xs text-muted-foreground">{run.lastError}</td>
                  <td className="py-2 text-right">{run.status === "DEAD" && <ActionButton url={`/api/v1/workflows/runs/${run.id}/retry`} label="Retry" />}</td>
                </tr>
              ))}
              {runs.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">No runs{status ? ` with this status` : " yet"}.</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </section>
  );
}

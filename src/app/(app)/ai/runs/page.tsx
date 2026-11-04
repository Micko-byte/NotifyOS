import Link from "next/link";
import { listRuns } from "@services/agent-runner";
import { hasPermission } from "@services/rbac";
import { statusText, toolLabel } from "@/components/agents/types";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AiNav } from "../ai-nav";

export default async function AgentRunsPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const user = await requireUser("agents.use");
  const canManage = hasPermission(user, "agents.manage");
  const all = canManage && (await searchParams).all === "true";
  const runs = await listRuns(db, user, { all });
  return (
    <section>
      <PageHeader title="Run history" description={all ? "Everyone's runs. Other people's words and answers are not shown." : "What you have asked the agents, and what they did."} />
      <AiNav canManage={canManage} />
      {canManage && (
        <div className="mb-4 flex gap-1.5">
          <Button size="sm" variant={all ? "outline" : "default"} asChild><Link href="/ai/runs">Mine</Link></Button>
          <Button size="sm" variant={all ? "default" : "outline"} asChild><Link href="/ai/runs?all=true">Everyone</Link></Button>
        </div>
      )}
      <div className="space-y-3">
        {runs.map((run) => (
          <Card key={run.id} data-testid="agent-run">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">{run.agent.name} agent{all ? `, for ${run.who}` : ""}</CardTitle>
                <Badge variant={run.status === "FAILED" ? "destructive" : "outline"}>{run.status === "COMPLETED" ? "Finished" : run.status === "FAILED" ? "Failed" : "Running"}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {formatDate(run.startedAt)} · {run.source.toLowerCase()} · {run.model} · {run.inputTokens + run.outputTokens} tokens · {run.costUsd === null ? "cost unknown" : `USD ${run.costUsd}`}
              </p>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {run.input && <p className="font-medium">{run.input}</p>}
              {run.output && <p className="whitespace-pre-wrap text-muted-foreground">{run.output}</p>}
              {run.error && <p className="text-destructive">{run.error}</p>}
              {run.toolCalls.length > 0 && (
                <ul className="space-y-1 text-xs">
                  {run.toolCalls.map((call) => (
                    <li key={call.id} data-status={call.status}>
                      <span className="font-medium capitalize">{toolLabel(call.tool)}</span>: {statusText(call.status)}{call.summary ? `. ${call.summary}` : ""}{call.error ? `. ${call.error}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ))}
        {runs.length === 0 && <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No runs yet.</p>}
      </div>
    </section>
  );
}

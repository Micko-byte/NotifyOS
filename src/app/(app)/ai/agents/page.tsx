import { agentUsage, listAgents } from "@services/agent-runner";
import { toolLabel } from "@/components/agents/types";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AiNav } from "../ai-nav";
import { EditAgent } from "./edit-agent";

const LEVELS: Record<number, string> = { 1: "Level 1: read only", 2: "Level 2: internal changes", 3: "Level 3: financial, with approval" };

export default async function AgentsPage() {
  const user = await requireUser("agents.manage");
  const [agents, usage] = await Promise.all([listAgents(db, user), agentUsage(db)]);
  return (
    <section>
      <PageHeader title="Agents and usage" description="Spend is this calendar month, in US dollars, as OpenAI charges it. An agent can never exceed the permissions of the person asking." />
      <AiNav canManage />
      <div className="grid gap-4 md:grid-cols-2">
        {agents.map((agent) => {
          const spent = usage.find((row) => row.agentId === agent.id);
          return (
            <Card key={agent.key} data-testid={`agent-${agent.key}`}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>{agent.name}</CardTitle>
                  <Badge variant={agent.enabled ? "default" : "outline"}>{agent.enabled ? "On" : "Off"}</Badge>
                </div>
                <CardDescription>{agent.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-muted-foreground">
                <p>{LEVELS[agent.maxLevel]} · {agent.model} · up to {agent.maxToolCalls} tool calls a request</p>
                <p data-testid="agent-usage">
                  {spent ? `${spent.runs} runs, ${spent.inputTokens + spent.outputTokens} tokens, USD ${spent.costUsd}` : "No runs this month"}
                  {spent && spent.unpricedRuns > 0 ? ` (${spent.unpricedRuns} runs on a model with no known price are not counted)` : ""}
                  {agent.monthlyBudgetUsd ? `, budget USD ${agent.monthlyBudgetUsd}` : ", no budget set"}
                </p>
                {agent.schedule && <p>Schedule: {agent.schedule}</p>}
                <p className="capitalize">Tools for your role: {agent.tools.map((item) => toolLabel(item.name)).join(", ") || "none"}</p>
                <EditAgent agent={{ key: agent.key, name: agent.name, enabled: agent.enabled, maxLevel: agent.maxLevel, model: agent.model, maxToolCalls: agent.maxToolCalls, monthlyBudgetUsd: agent.monthlyBudgetUsd, instructions: agent.instructions ?? "" }} />
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

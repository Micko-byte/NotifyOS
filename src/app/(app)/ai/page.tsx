import { hasPermission } from "@services/rbac";
import { AgentChat } from "@/components/agents/agent-chat";
import { PageHeader } from "@/components/forms";
import { Card, CardContent } from "@/components/ui/card";
import { requireUser } from "@/lib/server/session";
import { AiNav } from "./ai-nav";

export default async function AiPage() {
  const user = await requireUser("agents.use");
  return (
    <section>
      <PageHeader title="Sekani" description="Sekani acts within your own permissions. Financial actions wait for someone else to approve them." />
      <AiNav canManage={hasPermission(user, "agents.manage")} />
      <Card><CardContent className="flex h-[32rem] flex-col"><AgentChat /></CardContent></Card>
    </section>
  );
}

import { integrationStatuses } from "@services/integrations";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/server/session";

export default async function IntegrationsPage() {
  await requireUser("integrations.manage");
  const items = integrationStatuses();
  return (
    <section>
      <PageHeader title="Integrations" description="Shows whether each credential is present on the server. Values are never shown, and being present does not prove a credential works." />
      <div className="grid gap-4 md:grid-cols-2">
        {items.map((item) => (
          <Card key={item.key} data-testid={`integration-${item.key}`}>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>{item.name}</CardTitle>
                {item.configured
                  ? <Badge>Value present</Badge>
                  : <Badge variant={item.required ? "destructive" : "outline"}>{item.required ? "Needs attention" : "Not set"}</Badge>}
              </div>
              <CardDescription>{item.purpose}</CardDescription>
              <p className="pt-1 font-mono text-xs break-words text-muted-foreground">{item.variables.join(", ")}</p>
              {item.note && !item.configured && <p className="pt-1 text-xs text-destructive">{item.note}</p>}
            </CardHeader>
          </Card>
        ))}
      </div>
    </section>
  );
}

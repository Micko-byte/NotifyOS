import { refreshConfig } from "@services/integration-config";
import { integrationStatuses } from "@services/integrations";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { IntegrationEditor, TestEmail } from "./integration-editor";

export default async function IntegrationsPage() {
  await requireUser("integrations.manage");
  // Always current here, so a change shows as soon as it is saved.
  await refreshConfig(db, true);
  const items = integrationStatuses();
  const base = (process.env.AUTH_URL ?? "").replace(/\/$/, "");
  return (
    <section>
      <PageHeader title="Integrations" description="Enter keys for outside services. They are stored encrypted and never shown again. Being set does not prove a key works." />
      <div className="grid gap-4 md:grid-cols-2">
        {items.map((item) => (
          <Card key={item.key} data-testid={`integration-${item.key}`}>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>{item.name}</CardTitle>
                <div className="flex shrink-0 items-center gap-2">
                  {item.configured
                    ? <Badge>Set up</Badge>
                    : <Badge variant={item.required ? "destructive" : "outline"}>{item.required ? "Needs attention" : "Not set"}</Badge>}
                  {item.editable && <IntegrationEditor name={item.name} fields={item.fields} />}
                </div>
              </div>
              <CardDescription>{item.purpose}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <ul className="space-y-1 text-xs">
                {item.fields.map((field) => (
                  <li key={field.name} className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{field.label}</span>
                    <span className={`min-w-0 truncate text-right ${field.set ? "" : "text-muted-foreground"}`}>
                      {field.value ?? (field.set ? "Set" : field.required ? "Missing" : "Not set")}
                      {field.source === "environment" && " (server)"}
                    </span>
                  </li>
                ))}
              </ul>
              {!item.editable && <p className="text-xs text-muted-foreground">Starts the system, so it can only be set in the server environment.</p>}
              {item.note && <p className="text-xs break-words text-muted-foreground">{item.note.replace("<AUTH_URL>", base || "<your address>")}</p>}
              {item.key === "email" && item.configured && <TestEmail />}
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}

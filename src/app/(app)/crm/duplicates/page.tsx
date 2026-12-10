import { listDuplicateGroups } from "@services/crm";
import { hasPermission } from "@services/rbac";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { MergeGroup } from "./merge-group";

type Group = { key: string; records: { id: string; label: string; href: string }[] };

function Section({ title, type, groups, canMerge }: { title: string; type: "organisation" | "contact"; groups: Group[]; canMerge: boolean }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        {groups.length === 0 && <p className="text-sm text-muted-foreground">None found.</p>}
        <ul className="space-y-4 text-sm">
          {groups.map((group) => <MergeGroup key={group.key} type={type} groupKey={group.key} records={group.records} canMerge={canMerge} />)}
        </ul>
      </CardContent>
    </Card>
  );
}

export default async function DuplicatesPage() {
  const user = await requireUser("crm.read");
  const canMerge = hasPermission(user, "crm.write");
  const groups = await listDuplicateGroups(db);
  const contact = (c: (typeof groups.contactsByEmail)[number]["records"][number]) => ({ id: c.id, label: `${c.name} (${c.organisation.name})`, href: `/crm/organisations/${c.organisation.id}` });
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        New records are checked as they are created. This page lists records that already share a name, email or phone, such as ones someone chose to create anyway.
        {canMerge ? " Choose the record to keep, and the others are merged into it and archived." : " Someone who can edit the CRM can merge them."}
      </p>
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Organisations with the same name" type="organisation" canMerge={canMerge}
          groups={groups.organisations.map((g) => ({ key: g.key, records: g.records.map((o) => ({ id: o.id, label: o.name, href: `/crm/organisations/${o.id}` })) }))} />
        <Section title="Contacts with the same email" type="contact" canMerge={canMerge} groups={groups.contactsByEmail.map((g) => ({ key: g.key, records: g.records.map(contact) }))} />
        <Section title="Contacts with the same phone" type="contact" canMerge={canMerge} groups={groups.contactsByPhone.map((g) => ({ key: g.key, records: g.records.map(contact) }))} />
      </div>
    </div>
  );
}

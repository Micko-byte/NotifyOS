import Link from "next/link";
import { listDuplicateGroups } from "@services/crm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

function Group({ title, groups }: { title: string; groups: { key: string; records: { id: string; label: string; href: string }[] }[] }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        {groups.length === 0 && <p className="text-sm text-muted-foreground">None found.</p>}
        <ul className="space-y-3 text-sm">
          {groups.map((group) => (
            <li key={group.key}>
              <span className="font-mono text-xs text-muted-foreground">{group.key}</span>
              <ul className="mt-1 list-disc pl-5">
                {group.records.map((record) => <li key={record.id}><Link href={record.href} className="underline-offset-2 hover:underline">{record.label}</Link></li>)}
              </ul>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export default async function DuplicatesPage() {
  await requireUser("crm.read");
  const groups = await listDuplicateGroups(db);
  const contact = (c: (typeof groups.contactsByEmail)[number]["records"][number]) => ({ id: c.id, label: `${c.name} (${c.organisation.name})`, href: `/crm/organisations/${c.organisation.id}` });
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        New records are checked as they are created. This page lists records that already share a name, email or phone, such as ones someone chose to create anyway. Merging is not built, so fix these by editing or archiving a record.
      </p>
      <div className="grid gap-4 lg:grid-cols-3">
        <Group title="Organisations with the same name" groups={groups.organisations.map((g) => ({ key: g.key, records: g.records.map((o) => ({ id: o.id, label: o.name, href: `/crm/organisations/${o.id}` })) }))} />
        <Group title="Contacts with the same email" groups={groups.contactsByEmail.map((g) => ({ key: g.key, records: g.records.map(contact) }))} />
        <Group title="Contacts with the same phone" groups={groups.contactsByPhone.map((g) => ({ key: g.key, records: g.records.map(contact) }))} />
      </div>
    </div>
  );
}

import Link from "next/link";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NAV_ITEMS, visibleNavKeys } from "@/lib/navigation";
import { requireUser } from "@/lib/server/session";

export default async function HomePage() {
  const user = await requireUser();
  const keys = visibleNavKeys(user);
  const modules = NAV_ITEMS.filter((item) => keys.includes(item.key) && item.key !== "home");
  return (
    <section>
      <PageHeader
        title={`Welcome${user.name ? `, ${user.name}` : ""}`}
        description={`Signed in with: ${user.roles.map((r) => r.name).join(", ") || "no roles yet"}`}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {modules.map((item) => (
          <Link key={item.key} href={item.href} className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Card className="h-full transition-colors hover:border-ring">
              <CardHeader>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="flex size-9 items-center justify-center rounded-md bg-accent text-accent-foreground"><item.icon className="size-5" /></span>
                  {item.built ? <Badge>Available</Badge> : <Badge variant="outline">Phase {item.phase}</Badge>}
                </div>
                <CardTitle>{item.label}</CardTitle>
                <CardDescription>{item.description}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
      {modules.length === 0 && <p className="text-sm text-muted-foreground">Your role has no modules yet. Ask an administrator for access.</p>}
    </section>
  );
}

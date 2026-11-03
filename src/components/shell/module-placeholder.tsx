import { Construction } from "lucide-react";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { NavItem } from "@/lib/navigation";

/** An unbuilt module says exactly that. It never shows sample records or invented figures. */
export function ModulePlaceholder({ item }: { item: NavItem }) {
  return (
    <section>
      <PageHeader title={item.label} description={item.description}>
        <Badge variant="outline">Planned for Phase {item.phase}</Badge>
      </PageHeader>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Construction className="size-5 text-muted-foreground" /> Not built yet</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">Your role can open this module. When it is built, it will include:</p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {item.planned.map((entry) => <li key={entry}>{entry}</li>)}
          </ul>
        </CardContent>
      </Card>
    </section>
  );
}

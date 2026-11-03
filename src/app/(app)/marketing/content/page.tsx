import { listCampaigns, listContent } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { EditContent, NewContent } from "../marketing-forms";

export default async function ContentPage() {
  const user = await requireUser("marketing.read");
  const canWrite = hasPermission(user, "marketing.write");
  const [content, campaigns] = await Promise.all([listContent(db), canWrite ? listCampaigns(db) : []]);
  const items = toClient(content);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">A plan of what goes out when. Publishing happens on each channel, and you record it here.</p>
        {canWrite && <NewContent campaigns={campaigns.map((c) => ({ value: c.id, label: c.name }))} />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Publish date</TableHead><TableHead>Title</TableHead><TableHead>Channel</TableHead><TableHead>Campaign</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id} data-testid={`content-${item.title}`}>
                <TableCell className="whitespace-nowrap">{formatDate(item.publishDate)}</TableCell>
                <TableCell className="font-medium">{item.title}</TableCell>
                <TableCell>{item.channel}</TableCell>
                <TableCell>{item.campaign?.name}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(item.status)}</Badge></TableCell>
                <TableCell>{canWrite && <EditContent item={item} />}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={6}>No content planned yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

import Link from "next/link";
import { listDocuments, searchDocuments } from "@services/documents";
import { listRoles } from "@services/identity";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { UploadDocument } from "./document-forms";

/** ts_headline marks matches with << and >>. Rendering them as elements means document text is never treated as HTML. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(<<.*?>>)/g);
  return <>{parts.map((part, index) => (part.startsWith("<<") ? <mark key={index} className="rounded bg-accent px-0.5 text-accent-foreground">{part.slice(2, -2)}</mark> : part))}</>;
}

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser("documents.read");
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 200) || "";
  const canWrite = hasPermission(user, "documents.write");
  const [documents, roles, search] = await Promise.all([
    listDocuments(db, user), canWrite ? listRoles(db) : [], q.length >= 2 ? searchDocuments(db, user, { query: q }) : null,
  ]);
  return (
    <section className="space-y-4">
      <PageHeader title="Documents" description="Secure files and a searchable knowledge base.">
        {canWrite && <UploadDocument roles={roles.map((r) => ({ id: r.id, name: r.name }))} />}
      </PageHeader>
      <form className="flex max-w-xl gap-2">
        <Input name="q" defaultValue={q} placeholder="Search inside documents" aria-label="Search inside documents" />
        <Button type="submit" variant="outline">Search</Button>
      </form>

      {search && (
        <Card data-testid="search-results">
          <CardHeader><CardTitle>Results for &ldquo;{q}&rdquo;</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {search.notice && <p className="text-xs text-muted-foreground" data-testid="search-notice">{search.notice}</p>}
            <ul className="divide-y text-sm">
              {search.results.map((result, index) => (
                <li key={index} className="py-2" data-testid="search-result">
                  <p className="text-muted-foreground"><Snippet text={result.snippet} /></p>
                  <p className="mt-1 text-xs">
                    <Link href={`/documents/${result.documentId}`} className="font-medium underline">{result.title}</Link>
                    {" · "}version {result.version}{result.page ? ` · page ${result.page}` : ` · section ${result.chunk}`}
                  </p>
                </li>
              ))}
              {search.results.length === 0 && <li className="py-2 text-muted-foreground">Nothing found in the documents you can open.</li>}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Title</TableHead><TableHead>Category</TableHead><TableHead>Version</TableHead><TableHead>Updated</TableHead><TableHead>Access</TableHead></TableRow></TableHeader>
          <TableBody>
            {documents.map((document) => (
              <TableRow key={document.id} data-testid={`document-${document.title}`}>
                <TableCell><Link href={`/documents/${document.id}`} className="font-medium underline-offset-2 hover:underline">{document.title}</Link></TableCell>
                <TableCell>{document.category}</TableCell>
                <TableCell>{document.currentVersion?.version}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(document.updatedAt)}</TableCell>
                <TableCell className="space-x-1 whitespace-nowrap">
                  {document.isHr && <Badge variant="destructive">HR</Badge>}
                  {document.visibility === "ROLES" && <Badge variant="outline">Restricted</Badge>}
                  {document.approvedForAi && <Badge>AI approved</Badge>}
                </TableCell>
              </TableRow>
            ))}
            {documents.length === 0 && <EmptyRow colSpan={5}>No documents yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

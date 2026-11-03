import { notFound, redirect } from "next/navigation";
import { getDocument } from "@services/documents";
import { AppError } from "@services/errors";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { UploadDocument } from "../document-forms";

const SEARCH_STATUS: Record<string, string> = { PARSED: "Searchable", UNSUPPORTED: "Stored, not searchable", FAILED: "Could not read the text" };
const EMBED_STATUS: Record<string, string> = { DONE: "Vector search on", NOT_CONFIGURED: "Keyword only: OPENAI_API_KEY is not set", FAILED: "Embedding failed", NONE: "" };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "documents.read") && !hasPermission(user, "hr.read")) redirect("/forbidden");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const document = await getDocument(db, user, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const canChange = hasPermission(user, document.isHr ? "hr.write" : "documents.write");
  const canApprove = hasPermission(user, "documents.approve");
  const current = document.versions.find((version) => version.id === document.currentVersionId);

  return (
    <section className="space-y-4">
      <PageHeader title={document.title} description={[document.category, document.owner.name ?? document.owner.email, `Updated ${formatDate(document.updatedAt)}`].filter(Boolean).join(" · ")}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild><a href={`/api/v1/documents/${document.id}/download`}>Download</a></Button>
          {canChange && <UploadDocument documentId={document.id} />}
          {canChange && <ActionButton url={`/api/v1/documents/${document.id}`} method="DELETE" label="Archive" confirm="Archive this document? It will disappear from lists and search." redirectTo="/documents" />}
        </div>
      </PageHeader>
      {document.description && <p className="text-sm whitespace-pre-wrap">{document.description}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Access</CardTitle></CardHeader>
          <CardContent className="text-sm">
            {document.isHr ? <p><Badge variant="destructive">HR</Badge> Only people with HR access can open this.</p>
              : document.visibility === "ROLES" ? <p>Restricted to {document.roleAccess.map((access) => access.role.name).join(", ")} and its owner.</p>
              : <p>Everyone with document access.</p>}
          </CardContent>
        </Card>
        <Card data-testid="ai-approval">
          <CardHeader><CardTitle>AI access</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {document.isHr ? <p>HR documents can never be approved for AI.</p> : (
              <>
                <p>{document.approvedForAi ? <><Badge>Approved</Badge> AI agents may read this version, within the requesting person&apos;s access.</> : "Not approved. AI agents cannot read it."}</p>
                {canApprove && <ActionButton url={`/api/v1/documents/${document.id}/ai-approval`} body={{ approved: !document.approvedForAi }} label={document.approvedForAi ? "Withdraw approval" : "Approve for AI"} />}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {current && !document.isHr && current.parseStatus === "PARSED" && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" data-testid="index-status">
          {SEARCH_STATUS[current.parseStatus]}. {EMBED_STATUS[current.embedStatus]}{current.embedError ? `: ${current.embedError}` : ""}
          {canChange && current.embedStatus !== "DONE" && current.embedStatus !== "NONE" && <ActionButton url={`/api/v1/documents/${document.id}/reindex`} label="Try embedding again" variant="ghost" />}
        </p>
      )}

      <div>
        <h2 className="mb-3 font-semibold">Versions</h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Version</TableHead><TableHead>File</TableHead><TableHead>Size</TableHead><TableHead>Uploaded</TableHead><TableHead>Search</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {document.versions.map((version) => (
                <TableRow key={version.id} data-testid={`version-${version.version}`}>
                  <TableCell>{version.version} {version.id === document.currentVersionId && <Badge>Current</Badge>}</TableCell>
                  <TableCell>{version.filename}</TableCell>
                  <TableCell className="whitespace-nowrap">{(version.size / 1024).toFixed(1)} KB</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(version.createdAt)}<span className="block text-xs text-muted-foreground">{version.uploadedBy.name ?? version.uploadedBy.email}</span></TableCell>
                  <TableCell>{SEARCH_STATUS[version.parseStatus]}{version.parseStatus === "PARSED" ? ` (${version._count.chunks} sections)` : ""}</TableCell>
                  <TableCell><Button variant="ghost" size="sm" asChild><a href={`/api/v1/documents/${document.id}/download?version=${version.id}`}>Download</a></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </section>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { getEmployee } from "@services/people";
import { activeUserOptions } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { UploadDocument } from "../../documents/document-forms";
import { DecideLeave, EditEmployee, NewLeave, SensitivePanel } from "../people-forms";

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("hr.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const employee = toClient(await getEmployee(db, user, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }));
  const canWrite = hasPermission(user, "hr.write");
  const canSeeSensitive = hasPermission(user, "hr.sensitive");
  const users = canWrite ? await activeUserOptions(db) : [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">{employee.fullName} <Badge variant="outline">{titleCase(employee.status)}</Badge></h2>
          <p className="text-sm text-muted-foreground">{[employee.employeeNumber, employee.jobTitle, employee.department, employee.employmentType].filter(Boolean).join(" · ")}</p>
          <p className="text-sm text-muted-foreground">{[employee.workEmail, employee.phone, employee.startDate && `Started ${formatDate(employee.startDate)}`, employee.endDate && `Left ${formatDate(employee.endDate)}`].filter(Boolean).join(" · ")}</p>
        </div>
        {canWrite && <EditEmployee employee={employee} users={users.map((u) => ({ value: u.id, label: u.name ?? u.email }))} />}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {canSeeSensitive && (
          <Card>
            <CardHeader><CardTitle>Sensitive details</CardTitle></CardHeader>
            <CardContent><SensitivePanel employeeId={employee.id} canWrite={canWrite} /></CardContent>
          </Card>
        )}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between"><CardTitle>Leave</CardTitle>{canWrite && <NewLeave employeeId={employee.id} />}</CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {employee.leave.map((leave) => (
                <li key={leave.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{leave.type} · {formatDate(leave.startDate)} to {formatDate(leave.endDate)} <Badge variant="outline">{titleCase(leave.status)}</Badge></span>
                  {canWrite && leave.status === "PENDING" && employee.userId !== user.id && <DecideLeave id={leave.id} />}
                </li>
              ))}
              {employee.leave.length === 0 && <li className="py-2 text-muted-foreground">No leave recorded.</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Documents</CardTitle>
            {canWrite && <UploadDocument employeeId={employee.id} label="Upload HR document" />}
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-xs text-muted-foreground">Contracts and similar files. Visible only with HR access, and never approved for AI.</p>
            <ul className="divide-y text-sm">
              {employee.documents.map((document) => <li key={document.id} className="py-2"><Link href={`/documents/${document.id}`} className="underline-offset-2 hover:underline">{document.title}</Link></li>)}
              {employee.documents.length === 0 && <li className="py-2 text-muted-foreground">No documents yet.</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

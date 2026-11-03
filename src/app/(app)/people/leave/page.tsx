import Link from "next/link";
import { listEmployees, listLeave } from "@services/people";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { DecideLeave, NewLeave } from "../people-forms";

export default async function LeavePage() {
  const user = await requireUser("hr.read");
  const canWrite = hasPermission(user, "hr.write");
  const [leave, employees] = await Promise.all([listLeave(db, user), canWrite ? listEmployees(db, user) : []]);
  return (
    <>
      {canWrite && employees.length > 0 && <div className="mb-4 flex justify-end"><NewLeave employees={employees.map((e) => ({ value: e.id, label: e.fullName }))} /></div>}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Employee</TableHead><TableHead>Type</TableHead><TableHead>Dates</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {leave.map((row) => (
              <TableRow key={row.id} data-testid={`leave-${row.employee.fullName}`}>
                <TableCell><Link href={`/people/${row.employee.id}`} className="font-medium underline-offset-2 hover:underline">{row.employee.fullName}</Link></TableCell>
                <TableCell>{row.type}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(row.startDate)} to {formatDate(row.endDate)}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(row.status)}</Badge>{row.decisionNote && <span className="block text-xs text-muted-foreground">{row.decisionNote}</span>}</TableCell>
                <TableCell>{canWrite && row.status === "PENDING" && row.employee.userId !== user.id && <DecideLeave id={row.id} />}</TableCell>
              </TableRow>
            ))}
            {leave.length === 0 && <EmptyRow colSpan={5}>No leave recorded.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

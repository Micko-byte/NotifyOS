import Link from "next/link";
import { listEmployees } from "@services/people";
import { activeUserOptions } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewEmployee } from "./people-forms";

export default async function EmployeesPage() {
  const user = await requireUser("hr.read");
  const canWrite = hasPermission(user, "hr.write");
  const [employees, users] = await Promise.all([listEmployees(db, user), canWrite ? activeUserOptions(db) : []]);
  return (
    <>
      {canWrite && <div className="mb-4 flex justify-end"><NewEmployee users={users.map((u) => ({ value: u.id, label: u.name ?? u.email }))} /></div>}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Name</TableHead><TableHead>Job title</TableHead><TableHead>Department</TableHead><TableHead>Started</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {employees.map((employee) => (
              <TableRow key={employee.id} data-testid={`employee-${employee.fullName}`}>
                <TableCell className="whitespace-nowrap">{employee.employeeNumber}</TableCell>
                <TableCell><Link href={`/people/${employee.id}`} className="font-medium underline-offset-2 hover:underline">{employee.fullName}</Link></TableCell>
                <TableCell>{employee.jobTitle}</TableCell>
                <TableCell>{employee.department}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(employee.startDate)}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(employee.status)}</Badge></TableCell>
              </TableRow>
            ))}
            {employees.length === 0 && <EmptyRow colSpan={6}>No employees yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

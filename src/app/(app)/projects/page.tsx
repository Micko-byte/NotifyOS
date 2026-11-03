import Link from "next/link";
import { organisationOptions } from "@services/crm";
import { listProjects } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewProject } from "./project-forms";

export default async function ProjectsPage() {
  const user = await requireUser("projects.read");
  const canWrite = hasPermission(user, "projects.write");
  const [projects, organisations] = await Promise.all([listProjects(db), canWrite ? organisationOptions(db) : []]);
  return (
    <section>
      <PageHeader title="Projects" description="Deliver client work and see whether it is profitable.">
        {canWrite && organisations.length > 0 && <NewProject organisations={organisations.map((o) => ({ value: o.id, label: o.name }))} />}
      </PageHeader>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Project</TableHead><TableHead>Client</TableHead><TableHead>Due</TableHead><TableHead>Tasks done</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {projects.map((project) => (
              <TableRow key={project.id} data-testid={`project-${project.name}`}>
                <TableCell><Link href={`/projects/${project.id}`} className="font-medium underline-offset-2 hover:underline">{project.name}</Link></TableCell>
                <TableCell>{project.organisation.name}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(project.dueDate)}</TableCell>
                <TableCell>{project.doneCount} of {project.taskCount}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(project.status)}</Badge></TableCell>
              </TableRow>
            ))}
            {projects.length === 0 && <EmptyRow colSpan={5}>No projects yet. Winning a deal creates one, or add one here.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

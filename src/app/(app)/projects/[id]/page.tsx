import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { activeUserOptions, getProject, listTasks, listTimeEntries, projectProfitability } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { Alert, PageHeader } from "@/components/forms";
import { NewTask, TaskBoard, type BoardTask } from "@/components/task-board";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { EditProject, LogTime, NewMilestone } from "../project-forms";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("projects.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const project = toClient(await getProject(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }));
  const canSeeMoney = hasPermission(user, "finance.read");
  const [tasks, time, profit, users] = await Promise.all([
    listTasks(db, user, { projectId: id }), listTimeEntries(db, { projectId: id }),
    canSeeMoney ? projectProfitability(db, id) : null, activeUserOptions(db),
  ]);
  const canEdit = hasPermission(user, "projects.write");
  const canTask = hasPermission(user, "tasks.write");
  const people = users.map((u) => ({ value: u.id, label: u.name ?? u.email }));
  const milestones = project.milestones.map((m) => ({ value: m.id, label: m.name }));
  const kes = (amount: string) => formatMoney(amount, "KES");
  const hours = toClient(time);

  return (
    <section className="space-y-6">
      <PageHeader title={project.name} description={`${project.organisation.name}${project.dueDate ? ` · Due ${formatDate(project.dueDate)}` : ""}`}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{titleCase(project.status)}</Badge>
          {canTask && <LogTime projectId={id} tasks={tasks.map((t) => ({ value: t.id, label: t.title }))} />}
          {canEdit && <EditProject project={project} />}
        </div>
      </PageHeader>
      {project.description && <p className="text-sm whitespace-pre-wrap">{project.description}</p>}
      {project.opportunity && hasPermission(user, "sales.read") && <p className="text-sm">From deal <Link href={`/sales/opportunities/${project.opportunity.id}`} className="underline">{project.opportunity.title}</Link></p>}

      <div>
        <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Tasks</h2>{canTask && <NewTask projectId={id} people={people} milestones={milestones} />}</div>
        <TaskBoard tasks={toClient(tasks) as unknown as BoardTask[]} canWrite={canTask} people={people} milestones={milestones} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Milestones</CardTitle>
            {canEdit && <NewMilestone projectId={id} />}
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {project.milestones.map((milestone) => (
                <li key={milestone.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`milestone-${milestone.name}`}>
                  <span>{milestone.name} {milestone.completedAt && <Badge>Done</Badge>}<span className="block text-xs text-muted-foreground">{milestone.dueDate ? `Due ${formatDate(milestone.dueDate)}` : "No due date"}</span></span>
                  {canEdit && <ActionButton url={`/api/v1/milestones/${milestone.id}`} method="PATCH" body={{ completed: !milestone.completedAt }} label={milestone.completedAt ? "Reopen" : "Mark done"} />}
                </li>
              ))}
              {project.milestones.length === 0 && <li className="py-2 text-muted-foreground">No milestones yet.</li>}
            </ul>
          </CardContent>
        </Card>

        {profit ? (
          <Card data-testid="profitability">
            <CardHeader><CardTitle>Profitability in KES</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">Revenue, posted</dt><dd className="text-right">{kes(profit.revenue)}</dd>
                <dt className="text-muted-foreground">Direct costs, posted</dt><dd className="text-right">{kes(profit.directCosts)}</dd>
                <dt className="text-muted-foreground">Labour, estimated from {profit.hours} hours</dt><dd className="text-right">{kes(profit.labourCost)}</dd>
                <dt className="border-t pt-1.5 font-semibold">Profit</dt><dd className="border-t pt-1.5 text-right font-semibold" data-testid="project-profit">{kes(profit.profit)}</dd>
                {profit.marginPercent !== null && <><dt className="text-muted-foreground">Margin</dt><dd className="text-right">{profit.marginPercent}%</dd></>}
                {profit.budget && <><dt className="text-muted-foreground">Budget left after costs</dt><dd className="text-right">{kes(profit.budgetRemaining!)}</dd></>}
              </dl>
              {profit.unpricedHours !== "0.00" && <Alert>{profit.unpricedHours} logged hours have no cost rate, so labour is understated and profit overstated. Add rates in Finance settings.</Alert>}
              <p className="text-xs text-muted-foreground">Revenue and direct costs come from posted journals. Labour is a management estimate, not a ledger figure.</p>
            </CardContent>
          </Card>
        ) : (
          <Card><CardHeader><CardTitle>Profitability</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">Needs Finance access.</p></CardContent></Card>
        )}
      </div>

      <div>
        <h2 className="mb-3 font-semibold">Time logged</h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Who</TableHead><TableHead>Task</TableHead><TableHead>Notes</TableHead><TableHead className="text-right">Hours</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {hours.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap">{formatDate(entry.date)}</TableCell>
                  <TableCell>{entry.user.name ?? entry.user.email}</TableCell>
                  <TableCell>{entry.task?.title}</TableCell>
                  <TableCell>{entry.description}</TableCell>
                  <TableCell className="text-right">{entry.hours}</TableCell>
                  <TableCell>{(entry.userId === user.id || canEdit) && canTask && <ActionButton url={`/api/v1/time-entries/${entry.id}`} method="DELETE" label="Delete" variant="ghost" confirm="Delete this time entry?" />}</TableCell>
                </TableRow>
              ))}
              {hours.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No time logged yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
      </div>
    </section>
  );
}

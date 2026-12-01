"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { FormDialog, type FieldDef } from "@/components/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { formatDate, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";

const COLUMNS = ["TODO", "IN_PROGRESS", "REVIEW", "DONE"] as const;
type Status = (typeof COLUMNS)[number];

export type BoardTask = {
  id: string; title: string; description: string | null; status: Status; priority: "LOW" | "MEDIUM" | "HIGH"; dueDate: string | null;
  assigneeId: string | null; milestoneId: string | null;
  assignee: { email: string; name: string | null } | null; project: { id: string; name: string } | null; milestone: { id: string; name: string } | null;
};
type Option = { value: string; label: string };

const PRIORITIES: Option[] = [{ value: "MEDIUM", label: "Medium" }, { value: "HIGH", label: "High" }, { value: "LOW", label: "Low" }];

export function taskFields(people: Option[], milestones: Option[], task?: BoardTask): FieldDef[] {
  return [
    { name: "title", label: "Title", required: true, defaultValue: task?.title },
    { name: "description", label: "Details", type: "textarea", defaultValue: task?.description },
    { name: "assigneeId", label: "Assigned to", type: "select", options: people, blank: "Nobody yet", defaultValue: task?.assigneeId },
    { name: "priority", label: "Priority", type: "select", required: true, options: PRIORITIES, defaultValue: task?.priority },
    { name: "dueDate", label: "Due date", type: "date", defaultValue: formatDate(task?.dueDate) },
    ...(milestones.length > 0 ? [{ name: "milestoneId", label: "Milestone", type: "select" as const, options: milestones, blank: "None", defaultValue: task?.milestoneId }] : []),
  ];
}

export function NewTask({ projectId, people, milestones = [] }: { projectId?: string; people: Option[]; milestones?: Option[] }) {
  return (
    <FormDialog
      trigger="New task"
      title="New task"
      submitLabel="Create task"
      fields={taskFields(people, milestones)}
      onSubmit={(values) => api("/api/v1/tasks", { method: "POST", body: { ...values, projectId } })}
    />
  );
}

export function TaskBoard({ tasks, canWrite, people, milestones = [], showProject }: { tasks: BoardTask[]; canWrite: boolean; people: Option[]; milestones?: Option[]; showProject?: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState<Status | null>(null);

  async function move(id: string, status: Status) {
    setError(null);
    try {
      await api(`/api/v1/tasks/${id}`, { method: "PATCH", body: { status } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move this task");
    }
    router.refresh();
  }

  return (
    <>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 sm:snap-none" data-testid="task-board">
        {COLUMNS.map((column) => {
          const cards = tasks.filter((task) => task.status === column);
          return (
            <div
              key={column}
              data-testid={`tasks-${column}`}
              onDragOver={canWrite ? (event) => { event.preventDefault(); setOver(column); } : undefined}
              onDragLeave={canWrite ? () => setOver(null) : undefined}
              onDrop={canWrite ? (event) => {
                event.preventDefault();
                setOver(null);
                const id = event.dataTransfer.getData("text/plain");
                if (tasks.find((task) => task.id === id)?.status !== column) void move(id, column);
              } : undefined}
              className={cn("flex w-[82vw] max-w-72 shrink-0 snap-start flex-col rounded-lg sm:w-60 border bg-muted/50 p-2 lg:w-auto lg:min-w-40 lg:flex-1 lg:shrink", over === column && "border-ring bg-accent/40")}
            >
              <h3 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold">{titleCase(column)} <span className="text-xs font-normal text-muted-foreground">{cards.length}</span></h3>
              <ul className="flex flex-1 flex-col gap-2">
                {cards.map((task) => (
                  <li
                    key={task.id}
                    data-testid={`task-${task.title}`}
                    draggable={canWrite}
                    onDragStart={(event) => event.dataTransfer.setData("text/plain", task.id)}
                    className={cn("rounded-md border bg-card p-2.5 text-sm shadow-xs", canWrite && "cursor-grab active:cursor-grabbing")}
                  >
                    <p className="font-medium">{task.title}</p>
                    {showProject && task.project && <p className="text-xs text-muted-foreground">{task.project.name}</p>}
                    <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                      {task.priority === "HIGH" && <Badge variant="destructive">High</Badge>}
                      {task.dueDate && <span>Due {formatDate(task.dueDate)}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">{task.assignee ? task.assignee.name ?? task.assignee.email : "Unassigned"}{task.milestone ? ` · ${task.milestone.name}` : ""}</p>
                    {canWrite && (
                      <div className="mt-2 flex gap-1.5">
                        <select aria-label={`Move ${task.title}`} value={task.status} onChange={(event) => move(task.id, event.target.value as Status)} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-1.5 text-base sm:h-7 sm:text-xs">
                          {COLUMNS.map((option) => <option key={option} value={option}>{titleCase(option)}</option>)}
                        </select>
                        <FormDialogButton task={task} people={people} milestones={milestones} />
                      </div>
                    )}
                  </li>
                ))}
                {cards.length === 0 && <li className="rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground">No tasks</li>}
              </ul>
            </div>
          );
        })}
      </div>
    </>
  );
}

function FormDialogButton({ task, people, milestones }: { task: BoardTask; people: Option[]; milestones: Option[] }) {
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="ghost"
      title={`Edit ${task.title}`}
      fields={taskFields(people, milestones, task)}
      onSubmit={(values) => api(`/api/v1/tasks/${task.id}`, { method: "PATCH", body: values })}
    >
      <DeleteTask id={task.id} />
    </FormDialog>
  );
}

function DeleteTask({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={async () => {
          if (!window.confirm("Delete this task?")) return;
          try {
            await api(`/api/v1/tasks/${id}`, { method: "DELETE" });
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not delete");
          }
        }}
      >
        Delete task
      </Button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

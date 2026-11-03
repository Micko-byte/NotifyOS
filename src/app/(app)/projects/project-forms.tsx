"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

type Option = { value: string; label: string };
const today = () => new Date().toISOString().slice(0, 10);
const STATUSES = ["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"].map((value) => ({ value, label: value[0] + value.slice(1).toLowerCase().replace("_", " ") }));

export function NewProject({ organisations }: { organisations: Option[] }) {
  return (
    <FormDialog
      trigger="New project"
      title="New project"
      submitLabel="Create project"
      fields={[
        { name: "name", label: "Name", required: true },
        { name: "organisationId", label: "Client", type: "select", required: true, options: organisations },
        { name: "description", label: "Description", type: "textarea" },
        { name: "startDate", label: "Start date", type: "date" },
        { name: "dueDate", label: "Due date", type: "date" },
        { name: "budget", label: "Budget in KES", type: "number", min: "0", step: "0.01" },
      ]}
      onSubmit={(values) => api("/api/v1/projects", { method: "POST", body: values })}
    />
  );
}

export function EditProject({ project }: { project: { id: string; name: string; description: string | null; status: string; startDate: string | null; dueDate: string | null; budget: string | null } }) {
  return (
    <FormDialog
      trigger="Edit project"
      triggerVariant="outline"
      title={`Edit ${project.name}`}
      fields={[
        { name: "name", label: "Name", required: true, defaultValue: project.name },
        { name: "status", label: "Status", type: "select", required: true, options: STATUSES, defaultValue: project.status },
        { name: "description", label: "Description", type: "textarea", defaultValue: project.description },
        { name: "startDate", label: "Start date", type: "date", defaultValue: formatDate(project.startDate) },
        { name: "dueDate", label: "Due date", type: "date", defaultValue: formatDate(project.dueDate) },
        { name: "budget", label: "Budget in KES", type: "number", min: "0", step: "0.01", defaultValue: project.budget },
      ]}
      onSubmit={(values) => api(`/api/v1/projects/${project.id}`, { method: "PATCH", body: values })}
    />
  );
}

export function NewMilestone({ projectId }: { projectId: string }) {
  return (
    <FormDialog
      trigger="New milestone"
      triggerVariant="outline"
      title="New milestone"
      submitLabel="Create milestone"
      fields={[{ name: "name", label: "Name", required: true }, { name: "dueDate", label: "Due date", type: "date" }]}
      onSubmit={(values) => api(`/api/v1/projects/${projectId}/milestones`, { method: "POST", body: values })}
    />
  );
}

export function LogTime({ projectId, tasks }: { projectId: string; tasks: Option[] }) {
  return (
    <FormDialog
      trigger="Log time"
      triggerVariant="outline"
      title="Log your time"
      submitLabel="Log time"
      fields={[
        { name: "hours", label: "Hours", type: "number", required: true, min: "0.01", max: "24", step: "0.01" },
        { name: "date", label: "Date", type: "date", required: true, defaultValue: today() },
        { name: "taskId", label: "Task", type: "select", options: tasks },
        { name: "description", label: "What you did" },
      ]}
      onSubmit={(values) => api("/api/v1/time-entries", { method: "POST", body: { ...values, projectId } })}
    />
  );
}

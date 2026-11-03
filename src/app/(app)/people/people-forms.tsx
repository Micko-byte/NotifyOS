"use client";

import { useState } from "react";
import { Alert } from "@/components/forms";
import { FormDialog, type FieldDef } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

type Option = { value: string; label: string };
type Employee = { id: string; fullName: string; userId: string | null; workEmail: string | null; phone: string | null; jobTitle: string | null; department: string | null; employmentType: string | null; startDate: string | null; endDate: string | null; status: string };
const STATUSES = [{ value: "ACTIVE", label: "Active" }, { value: "ON_LEAVE", label: "On leave" }, { value: "TERMINATED", label: "Left" }];

const fields = (users: Option[], employee?: Employee): FieldDef[] => [
  { name: "fullName", label: "Full name", required: true, defaultValue: employee?.fullName },
  { name: "jobTitle", label: "Job title", defaultValue: employee?.jobTitle },
  { name: "department", label: "Department", defaultValue: employee?.department },
  { name: "employmentType", label: "Employment type", placeholder: "Permanent, contract, intern", defaultValue: employee?.employmentType },
  { name: "workEmail", label: "Work email", type: "email", defaultValue: employee?.workEmail },
  { name: "phone", label: "Phone", type: "tel", defaultValue: employee?.phone },
  { name: "startDate", label: "Start date", type: "date", defaultValue: formatDate(employee?.startDate) },
  { name: "endDate", label: "End date", type: "date", defaultValue: formatDate(employee?.endDate) },
  { name: "status", label: "Status", type: "select", required: true, options: STATUSES, defaultValue: employee?.status },
  { name: "userId", label: "Notify OS user", type: "select", options: users, defaultValue: employee?.userId, hint: "Stops this person deciding their own leave." },
];

export function NewEmployee({ users }: { users: Option[] }) {
  return <FormDialog trigger="New employee" title="New employee" submitLabel="Create employee" fields={fields(users)} onSubmit={(values) => api("/api/v1/employees", { method: "POST", body: values })} />;
}

export function EditEmployee({ employee, users }: { employee: Employee; users: Option[] }) {
  return <FormDialog trigger="Edit" triggerVariant="outline" title={`Edit ${employee.fullName}`} fields={fields(users, employee)} onSubmit={(values) => api(`/api/v1/employees/${employee.id}`, { method: "PATCH", body: values })} />;
}

const SENSITIVE: { name: string; label: string; type?: "number" }[] = [
  { name: "nationalId", label: "National ID" },
  { name: "kraPin", label: "KRA PIN" },
  { name: "nssfNumber", label: "NSSF number" },
  { name: "shaNumber", label: "SHA number" },
  { name: "bankName", label: "Bank" },
  { name: "bankAccount", label: "Bank account" },
  { name: "salary", label: "Monthly salary in KES", type: "number" },
  { name: "emergencyContact", label: "Emergency contact" },
];

/** Nothing is sent to the browser until someone asks, and each reveal is written to the audit log. */
export function SensitivePanel({ employeeId, canWrite }: { employeeId: string; canWrite: boolean }) {
  const [values, setValues] = useState<Record<string, string | null> | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function reveal() {
    setError(null);
    try {
      setValues(await api<Record<string, string | null>>(`/api/v1/employees/${employeeId}/sensitive`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read these details");
    }
  }
  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      {values ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="sensitive-values">
          {SENSITIVE.map((field) => <div key={field.name} className="contents"><dt className="text-muted-foreground">{field.label}</dt><dd>{values[field.name] || "Not recorded"}</dd></div>)}
        </dl>
      ) : <p className="text-sm text-muted-foreground">Hidden. Showing these details is recorded in the audit log.</p>}
      <div className="flex flex-wrap gap-2">
        {values ? <Button variant="outline" size="sm" onClick={() => setValues(null)}>Hide</Button> : <Button variant="outline" size="sm" onClick={reveal}>Show details</Button>}
        {canWrite && (
          <FormDialog
            trigger="Edit details"
            triggerVariant="outline"
            title="Sensitive details"
            description="Encrypted before they are stored. Blank fields are cleared."
            fields={SENSITIVE.map((field) => ({ ...field, defaultValue: values?.[field.name] ?? undefined, ...(field.type ? { min: "0", step: "0.01" } : {}) }))}
            onSubmit={async (next) => {
              await api(`/api/v1/employees/${employeeId}/sensitive`, { method: "PUT", body: next });
              setValues(null);
            }}
          />
        )}
      </div>
    </div>
  );
}

export function NewLeave({ employees, employeeId }: { employees?: Option[]; employeeId?: string }) {
  return (
    <FormDialog
      trigger="Record leave"
      title="Record leave"
      submitLabel="Save request"
      fields={[
        ...(employeeId ? [] : [{ name: "employeeId", label: "Employee", type: "select" as const, required: true, options: employees }]),
        { name: "type", label: "Type", required: true, placeholder: "Annual, sick, parental" },
        { name: "startDate", label: "From", type: "date", required: true },
        { name: "endDate", label: "To", type: "date", required: true },
        { name: "reason", label: "Reason" },
      ]}
      onSubmit={(values) => api("/api/v1/leave", { method: "POST", body: { ...values, ...(employeeId ? { employeeId } : {}) } })}
    />
  );
}

export function DecideLeave({ id }: { id: string }) {
  return (
    <div className="flex gap-1.5">
      <FormDialog trigger="Approve" triggerVariant="outline" title="Approve leave" submitLabel="Approve" fields={[{ name: "note", label: "Note" }]} onSubmit={(values) => api(`/api/v1/leave/${id}/decide`, { method: "POST", body: { approved: true, note: values.note } })} />
      <FormDialog trigger="Reject" triggerVariant="outline" title="Reject leave" submitLabel="Reject" fields={[{ name: "note", label: "Reason", required: true }]} onSubmit={(values) => api(`/api/v1/leave/${id}/decide`, { method: "POST", body: { approved: false, note: values.note } })} />
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { FormDialog, type FieldDef } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

type Option = { value: string; label: string };

const organisationFields = (current?: Record<string, string | null | undefined>): FieldDef[] => [
  { name: "name", label: "Name", required: true, defaultValue: current?.name },
  { name: "domain", label: "Website or domain", placeholder: "example.co.ke", defaultValue: current?.domain },
  { name: "phone", label: "Phone", type: "tel", defaultValue: current?.phone },
  { name: "industry", label: "Industry", defaultValue: current?.industry },
  { name: "address", label: "Address", defaultValue: current?.address },
  { name: "notes", label: "Notes", type: "textarea", defaultValue: current?.notes },
];

export function NewOrganisation() {
  return (
    <FormDialog
      trigger="New organisation"
      title="New organisation"
      fields={organisationFields()}
      submitLabel="Create organisation"
      onSubmit={(values, allowDuplicate) => api("/api/v1/organisations", { method: "POST", body: { ...values, allowDuplicate } })}
    />
  );
}

export function EditOrganisation({ organisation }: { organisation: { id: string; name: string; domain: string | null; phone: string | null; industry: string | null; address: string | null; notes: string | null } }) {
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="outline"
      title={`Edit ${organisation.name}`}
      fields={organisationFields(organisation)}
      onSubmit={(values, allowDuplicate) => api(`/api/v1/organisations/${organisation.id}`, { method: "PATCH", body: { ...values, allowDuplicate } })}
    />
  );
}

export function ArchiveOrganisation({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        variant="outline"
        onClick={async () => {
          if (!window.confirm("Archive this organisation? It will disappear from lists.")) return;
          try {
            await api(`/api/v1/organisations/${id}`, { method: "DELETE" });
            router.push("/crm");
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not archive");
          }
        }}
      >
        Archive
      </Button>
      {error && <div className="w-full"><Alert>{error}</Alert></div>}
    </>
  );
}

export function NewContact({ organisationId, organisations }: { organisationId?: string; organisations?: Option[] }) {
  const fields: FieldDef[] = [
    ...(organisationId ? [] : [{ name: "organisationId", label: "Organisation", type: "select" as const, required: true, options: organisations }]),
    { name: "name", label: "Name", required: true },
    { name: "jobTitle", label: "Job title" },
    { name: "email", label: "Email", type: "email" },
    { name: "phone", label: "Phone", type: "tel", placeholder: "0712 345 678" },
  ];
  return (
    <FormDialog
      trigger="New contact"
      title="New contact"
      fields={fields}
      submitLabel="Create contact"
      onSubmit={(values, allowDuplicate) => api("/api/v1/contacts", { method: "POST", body: { ...values, ...(organisationId ? { organisationId } : {}), allowDuplicate } })}
    />
  );
}

export function NewLead({ campaigns = [] }: { campaigns?: Option[] }) {
  return (
    <FormDialog
      trigger="New lead"
      title="New lead"
      fields={[
        { name: "name", label: "Person's name", required: true },
        { name: "company", label: "Company" },
        { name: "email", label: "Email", type: "email" },
        { name: "phone", label: "Phone", type: "tel" },
        { name: "source", label: "Source", placeholder: "Referral, website, event" },
        ...(campaigns.length > 0 ? [{ name: "campaignId", label: "Campaign", type: "select" as const, options: campaigns }] : []),
        { name: "notes", label: "Notes", type: "textarea" },
      ]}
      submitLabel="Create lead"
      onSubmit={(values, allowDuplicate) => api("/api/v1/leads", { method: "POST", body: { ...values, allowDuplicate } })}
    />
  );
}

export function LeadStatusSelect({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <select
        aria-label="Lead status"
        defaultValue={status}
        className="h-9 rounded-md border border-input bg-transparent px-2 text-base sm:h-8 sm:text-sm"
        onChange={async (event) => {
          setError(null);
          try {
            await api(`/api/v1/leads/${id}`, { method: "PATCH", body: { status: event.target.value } });
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not update");
          }
        }}
      >
        {["NEW", "CONTACTED", "QUALIFIED", "DISQUALIFIED"].map((value) => <option key={value} value={value}>{value[0] + value.slice(1).toLowerCase()}</option>)}
      </select>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </>
  );
}

export function ConvertLead({ lead, organisations, currencies }: { lead: { id: string; name: string; company: string | null }; organisations: Option[]; currencies: string[] }) {
  const router = useRouter();
  return (
    <FormDialog
      trigger="Convert"
      triggerVariant="outline"
      title={`Convert ${lead.name}`}
      description="Creates a contact and an open deal, plus an organisation if you do not choose an existing one."
      submitLabel="Convert lead"
      fields={[
        { name: "organisationId", label: "Existing organisation", type: "select", options: organisations, blank: "Create a new one" },
        { name: "organisationName", label: "New organisation name", defaultValue: lead.company, hint: "Used only when no existing organisation is chosen." },
        { name: "title", label: "Deal title", required: true, defaultValue: lead.company ? `${lead.company} deal` : `${lead.name} deal` },
        { name: "value", label: "Deal value, excluding tax", required: true, type: "number", min: "0", step: "0.01" },
        { name: "currency", label: "Currency", type: "select", required: true, options: currencies.map((code) => ({ value: code, label: code })) },
      ]}
      onSubmit={async (values, allowDuplicate) => {
        const result = await api<{ opportunityId: string }>(`/api/v1/leads/${lead.id}/convert`, { method: "POST", body: { ...values, allowDuplicate } });
        router.push(`/sales/opportunities/${result.opportunityId}`);
      }}
    />
  );
}

const ACTIVITY_TYPES = ["NOTE", "CALL", "EMAIL", "MEETING", "TASK"].map((value) => ({ value, label: value[0] + value.slice(1).toLowerCase() }));

export function NewActivity({ link }: { link: { organisationId?: string; contactId?: string; leadId?: string; opportunityId?: string } }) {
  return (
    <FormDialog
      trigger="Log activity"
      triggerVariant="outline"
      title="Log activity"
      submitLabel="Save activity"
      fields={[
        { name: "type", label: "Type", type: "select", required: true, options: ACTIVITY_TYPES },
        { name: "subject", label: "Subject", required: true },
        { name: "body", label: "Details", type: "textarea" },
        { name: "dueAt", label: "Due date", type: "date", hint: "Set this to track it as a follow-up." },
      ]}
      onSubmit={(values) => api("/api/v1/activities", { method: "POST", body: { ...values, ...link } })}
    />
  );
}

export function CompleteActivity({ id, completed }: { id: string; completed: boolean }) {
  const router = useRouter();
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        await api(`/api/v1/activities/${id}`, { method: "PATCH", body: { completed: !completed } });
        router.refresh();
      }}
    >
      {completed ? "Reopen" : "Mark done"}
    </Button>
  );
}

"use client";

import { FormDialog, type FieldDef } from "@/components/form-dialog";
import { api } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

const STATUSES = ["PROSPECT", "ACTIVE", "PAUSED", "ENDED"].map((value) => ({ value, label: value[0] + value.slice(1).toLowerCase() }));
type Partner = { id: string; name: string; type: string | null; status: string; contactName: string | null; email: string | null; phone: string | null; website: string | null; notes: string | null; nextFollowUpAt: string | null };

const fields = (partner?: Partner): FieldDef[] => [
  { name: "name", label: "Name", required: true, defaultValue: partner?.name },
  { name: "type", label: "Type", placeholder: "Referral, reseller, technology", defaultValue: partner?.type },
  { name: "status", label: "Status", type: "select", required: true, options: STATUSES, defaultValue: partner?.status },
  { name: "contactName", label: "Contact person", defaultValue: partner?.contactName },
  { name: "email", label: "Email", type: "email", defaultValue: partner?.email },
  { name: "phone", label: "Phone", type: "tel", defaultValue: partner?.phone },
  { name: "website", label: "Website", defaultValue: partner?.website },
  { name: "nextFollowUpAt", label: "Next follow-up", type: "date", defaultValue: formatDate(partner?.nextFollowUpAt) },
  { name: "notes", label: "Notes", type: "textarea", defaultValue: partner?.notes },
];

export function NewPartner() {
  return <FormDialog trigger="New partner" title="New partner" submitLabel="Create partner" fields={fields()} onSubmit={(values) => api("/api/v1/partners", { method: "POST", body: values })} />;
}

export function EditPartner({ partner }: { partner: Partner }) {
  return <FormDialog trigger="Edit" triggerVariant="outline" title={`Edit ${partner.name}`} fields={fields(partner)} onSubmit={(values) => api(`/api/v1/partners/${partner.id}`, { method: "PATCH", body: values })} />;
}

export function AddNote({ partnerId }: { partnerId: string }) {
  return (
    <FormDialog
      trigger="Add note"
      triggerVariant="outline"
      title="Add note"
      submitLabel="Save note"
      fields={[{ name: "body", label: "Note", type: "textarea", required: true }, { name: "nextFollowUpAt", label: "Next follow-up", type: "date", hint: "Blank keeps the current date." }]}
      onSubmit={({ nextFollowUpAt, ...values }) => api(`/api/v1/partners/${partnerId}/notes`, { method: "POST", body: { ...values, ...(nextFollowUpAt ? { nextFollowUpAt } : {}) } })}
    />
  );
}

export function AddAgreement({ partnerId }: { partnerId: string }) {
  return (
    <FormDialog
      trigger="Add agreement"
      triggerVariant="outline"
      title="Add agreement"
      submitLabel="Save agreement"
      fields={[
        { name: "title", label: "Title", required: true },
        { name: "startDate", label: "Start date", type: "date" },
        { name: "endDate", label: "End date", type: "date" },
        { name: "commissionRate", label: "Commission as a fraction", type: "number", min: "0", max: "1", step: "0.0001", hint: "0.1 means 10%." },
        { name: "terms", label: "Terms", type: "textarea" },
      ]}
      onSubmit={(values) => api(`/api/v1/partners/${partnerId}/agreements`, { method: "POST", body: values })}
    />
  );
}

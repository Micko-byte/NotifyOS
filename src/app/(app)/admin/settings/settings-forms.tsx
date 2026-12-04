"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";

type Company = Record<"legalName" | "tradingName" | "kraPin" | "registrationNumber" | "email" | "phone" | "address" | "website", string | null>;
type Retention = Record<"readNotificationsDays" | "agentConversationDays" | "finishedWorkflowRunsDays", number | null>;

export function EditCompanyDetails({ company }: { company: Company }) {
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="outline"
      title="Company details"
      description="Leave a field empty to clear it."
      submitLabel="Save"
      fields={[
        { name: "legalName", label: "Legal name", defaultValue: company.legalName, placeholder: "Notify Labs Limited" },
        { name: "tradingName", label: "Trading name", defaultValue: company.tradingName },
        { name: "kraPin", label: "KRA PIN", defaultValue: company.kraPin, placeholder: "P051234567X" },
        { name: "registrationNumber", label: "Registration number", defaultValue: company.registrationNumber, placeholder: "PVT-..." },
        { name: "email", label: "Email", type: "email", defaultValue: company.email },
        { name: "phone", label: "Phone", type: "tel", defaultValue: company.phone, placeholder: "+254 ..." },
        { name: "address", label: "Address", type: "textarea", defaultValue: company.address },
        { name: "website", label: "Website", defaultValue: company.website, placeholder: "https://" },
      ]}
      onSubmit={(values) => api("/api/v1/settings/company", { method: "PUT", body: values })}
    />
  );
}

export function EditRetention({ policy }: { policy: Retention }) {
  const field = (name: keyof Retention, label: string, min: number) => ({
    name, label, type: "number" as const, min: String(min), max: "3650", step: "1", defaultValue: policy[name],
    hint: `Empty keeps them forever. At least ${min} days.`,
  });
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="outline"
      title="Data retention"
      description="Clean-up runs each night at 02:30 Nairobi time. Removed records cannot be brought back."
      submitLabel="Save"
      fields={[
        field("readNotificationsDays", "Delete read notifications after (days)", 7),
        field("agentConversationDays", "Clear Sekani conversation text after (days)", 30),
        field("finishedWorkflowRunsDays", "Delete successful background jobs after (days)", 30),
      ]}
      onSubmit={(values) => api("/api/v1/settings/retention", { method: "PUT", body: values })}
    />
  );
}

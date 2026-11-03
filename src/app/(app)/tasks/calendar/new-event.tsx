"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";

export function NewEvent() {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <FormDialog
      trigger="New event"
      title="New event"
      submitLabel="Create event"
      fields={[
        { name: "title", label: "Title", required: true },
        { name: "startDate", label: "Date", type: "date", required: true, defaultValue: today },
        { name: "location", label: "Location" },
        { name: "notes", label: "Notes", type: "textarea" },
        { name: "shared", label: "Who can see it?", type: "select", required: true, options: [{ value: "no", label: "Only me" }, { value: "yes", label: "Everyone" }] },
      ]}
      onSubmit={({ startDate, shared, ...values }) => api("/api/v1/calendar/events", {
        method: "POST",
        body: { ...values, startsAt: startDate, endsAt: `${startDate}T23:59:59.000Z`, shared: shared === "yes" },
      })}
    />
  );
}

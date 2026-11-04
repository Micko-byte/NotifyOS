"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";

type Agent = { key: string; name: string; enabled: boolean; maxLevel: number; model: string; maxToolCalls: number; monthlyBudgetUsd: string | null; instructions: string };

export function EditAgent({ agent }: { agent: Agent }) {
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="outline"
      title={`Edit the ${agent.name} agent`}
      description="Every change is audited. The tools an agent has are set in code and cannot be widened here."
      fields={[
        { name: "enabled", label: "Status", type: "select", required: true, defaultValue: agent.enabled ? "true" : "false", options: [{ value: "true", label: "On" }, { value: "false", label: "Off" }] },
        { name: "maxLevel", label: "Highest autonomy level", type: "select", required: true, defaultValue: String(agent.maxLevel), options: [{ value: "1", label: "1: read only" }, { value: "2", label: "2: internal changes" }, { value: "3", label: "3: financial, with approval" }] },
        { name: "model", label: "Model", required: true, defaultValue: agent.model, hint: "A model with no known price still works, but its cost is recorded as unknown." },
        { name: "maxToolCalls", label: "Tool calls per request", type: "number", required: true, min: "1", max: "25", step: "1", defaultValue: agent.maxToolCalls },
        { name: "monthlyBudgetUsd", label: "Monthly budget, USD", defaultValue: agent.monthlyBudgetUsd, hint: "The agent stops for the month once it reaches this." },
        { name: "instructions", label: "Instructions", type: "textarea", required: true, defaultValue: agent.instructions },
      ]}
      onSubmit={(values) => api(`/api/v1/agents/${agent.key}`, {
        method: "PATCH",
        body: {
          enabled: values.enabled === "true", maxLevel: Number(values.maxLevel), model: values.model, maxToolCalls: Number(values.maxToolCalls),
          monthlyBudgetUsd: values.monthlyBudgetUsd.trim() || null, instructions: values.instructions,
        },
      })}
    />
  );
}

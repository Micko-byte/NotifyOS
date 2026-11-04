"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { statusText, toolLabel, type ToolCall } from "./types";

/** What the agent did or wants to do. Anything that needs a person's confirmation can only be confirmed here. */
export function ToolCallList({ calls, onChanged }: { calls: ToolCall[]; onChanged?: (id: string, status: string, error: string | null) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function answer(id: string, confirmed: boolean) {
    setBusy(id);
    setProblem(null);
    try {
      const result = await api<{ status: string; error: string | null }>(`/api/v1/agents/tool-calls/${id}/confirm`, { method: "POST", body: { confirmed } });
      onChanged?.(id, result.status, result.error);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  if (calls.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1.5 text-xs" data-testid="tool-calls">
      {calls.map((call) => (
        <li key={call.id} className="rounded-xl border p-2.5" data-testid="tool-call" data-tool={call.tool} data-status={call.status}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium capitalize">{toolLabel(call.tool)}</span>
            <Badge variant={call.status === "EXECUTED" ? "secondary" : call.status === "FAILED" || call.status === "DENIED" ? "destructive" : "outline"}>{statusText(call.status)}</Badge>
          </div>
          {call.summary && <p className="mt-1 text-muted-foreground">{call.summary}</p>}
          {call.error && <p className="mt-1 text-destructive">{call.error}</p>}
          {call.status === "AWAITING_CONFIRMATION" && (
            <div className="mt-2 flex gap-2">
              <Button size="sm" className="rounded-full" disabled={busy === call.id} onClick={() => answer(call.id, true)}>Confirm</Button>
              <Button size="sm" variant="outline" className="rounded-full" disabled={busy === call.id} onClick={() => answer(call.id, false)}>Cancel</Button>
            </div>
          )}
        </li>
      ))}
      {problem && <li role="alert" className="text-destructive">{problem}</li>}
    </ul>
  );
}

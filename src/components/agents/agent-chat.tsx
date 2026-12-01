"use client";

import { ArrowUp } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client/api";
import { SekaniMark } from "./sekani-mark";
import { ToolCallList } from "./tool-call-list";
import type { AgentsResponse, RunResult, ToolCall } from "./types";

type Turn = { key: string; role: "you" | "agent"; text: string; agentName?: string; calls?: ToolCall[] };

/** A conversation with one agent. Every reply comes from the server, so a failure shows as a failure and never as an answer. */
export function AgentChat({ initialAgent = "executive" }: { initialAgent?: string }) {
  const id = useId();
  const [data, setData] = useState<AgentsResponse | null>(null);
  const [agentKey, setAgentKey] = useState(initialAgent);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    api<AgentsResponse>("/api/v1/agents").then((result) => { if (live) setData(result); }).catch((err) => { if (live) setError(err instanceof Error ? err.message : "The agents could not be loaded"); });
    return () => { live = false; };
  }, []);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "nearest" }); }, [turns.length, busy]);

  const agent = data?.agents.find((item) => item.key === agentKey);
  const enabled = (data?.agents ?? []).filter((item) => item.enabled);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = message.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setMessage("");
    setTurns((current) => [...current, { key: `you-${current.length}`, role: "you", text }]);
    try {
      const run = await api<RunResult>(`/api/v1/agents/${agentKey}/runs`, { method: "POST", body: { message: text, conversationId } });
      setConversationId(run.conversationId);
      setTurns((current) => [...current, { key: run.id, role: "agent", agentName: run.agent.name, text: run.output ?? "", calls: run.toolCalls }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="agent-chat">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <Label htmlFor={`${id}-agent`} className="shrink-0 text-xs text-muted-foreground">Agent</Label>
          <select
            id={`${id}-agent`}
            value={agentKey}
            onChange={(event) => { setAgentKey(event.target.value); setConversationId(undefined); setTurns([]); setError(null); }}
            className="h-9 w-full rounded-full border border-input bg-transparent px-3.5 text-base sm:text-sm"
          >
            {enabled.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
            {enabled.length === 0 && <option value={agentKey}>Loading...</option>}
          </select>
        </div>
        {agent && <p className="text-xs text-muted-foreground">{agent.description}</p>}
      </div>

      {data && !data.openAiConfigured && <Alert>OPENAI_API_KEY is not set, so Sekani is off. Add it on the server to turn it on.</Alert>}

      <div className="min-h-32 flex-1 space-y-4 overflow-y-auto" aria-live="polite" data-testid="agent-turns">
        {turns.length === 0 && !busy && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <SekaniMark className="size-12 text-base" />
            <div>
              <p className="text-sm font-medium">Hi, I&apos;m Sekani</p>
              <p className="text-xs text-muted-foreground">Ask for a briefing, or tell me what needs doing.</p>
            </div>
          </div>
        )}
        {turns.map((turn) => turn.role === "you" ? (
          <div key={turn.key} data-testid="turn-you" className="ml-10 flex justify-end">
            <p className="rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm whitespace-pre-wrap text-primary-foreground">{turn.text}</p>
          </div>
        ) : (
          <div key={turn.key} data-testid="turn-agent" className="mr-4 flex gap-2.5">
            <SekaniMark />
            <div className="min-w-0 flex-1">
              <p className="mb-1 text-xs font-medium text-muted-foreground">Sekani · {turn.agentName}</p>
              <div className="rounded-2xl rounded-tl-md bg-muted px-3.5 py-2 text-sm">
                <p className="whitespace-pre-wrap">{turn.text}</p>
              </div>
              {turn.calls && (
                <ToolCallList
                  calls={turn.calls}
                  onChanged={(callId, status, callError) => setTurns((current) => current.map((item) => item.key === turn.key ? { ...item, calls: item.calls?.map((call) => call.id === callId ? { ...call, status, error: callError } : call) } : item))}
                />
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2.5">
            <SekaniMark />
            <p className="rounded-2xl rounded-tl-md bg-muted px-3.5 py-2 text-sm text-muted-foreground" role="status">Working on it...</p>
          </div>
        )}
        <div ref={end} />
      </div>

      {error && <Alert>{error}</Alert>}

      <form onSubmit={send} className="flex items-end gap-2 rounded-3xl border border-input bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring/50">
        <Textarea aria-label="Message to Sekani" value={message} maxLength={4000} rows={1} placeholder="Ask Sekani..." className="max-h-32 min-h-9 resize-none border-0 bg-transparent py-2 pl-3 shadow-none focus-visible:ring-0 dark:bg-transparent" onChange={(event) => setMessage(event.target.value)} onKeyDown={onKeyDown} disabled={data !== null && !data.openAiConfigured} />
        <Button type="submit" size="icon" aria-label="Send" className="size-9 shrink-0 rounded-full" disabled={busy || !message.trim() || !data?.openAiConfigured}><ArrowUp className="size-4" /></Button>
      </form>
    </div>
  );
}

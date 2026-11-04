export type ToolCall = { id: string; tool: string; level: number; status: string; summary: string | null; error: string | null };
export type RunResult = { id: string; conversationId: string; status: string; output: string | null; error: string | null; toolCalls: ToolCall[]; agent: { key: string; name: string } };
export type AgentOption = { key: string; name: string; description: string; enabled: boolean; maxLevel: number; tools: { name: string; level: number }[] };
export type AgentsResponse = { agents: AgentOption[]; openAiConfigured: boolean };
export const toolLabel = (name: string) => name.replaceAll("_", " ");

const STATUS_TEXT: Record<string, string> = {
  EXECUTED: "Done",
  DENIED: "Refused",
  FAILED: "Failed",
  AWAITING_CONFIRMATION: "Needs your confirmation",
  CANCELLED: "Cancelled",
  AWAITING_APPROVAL: "Waiting for approval",
  REJECTED: "Rejected",
};
export const statusText = (status: string) => STATUS_TEXT[status] ?? status;

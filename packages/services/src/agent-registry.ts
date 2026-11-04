import type { PrismaClient } from "@prisma/client";
import type { AutonomyLevel } from "./rbac";

export type AgentDefinition = { key: string; name: string; description: string; instructions: string; model: string; maxLevel: AutonomyLevel; tools: string[]; schedule?: string };

const READ_COMMON = ["search_documents", "list_my_tasks"];
const FAST = "gpt-5.4-mini";
const DEEP = "gpt-6.1-terra";

/** The tool list is code, so it cannot be widened from the screen. Instructions, model, level and limits are editable. */
export const AGENT_DEFINITIONS: AgentDefinition[] = [
  { key: "executive", name: "Executive", description: "Briefings across the company, drawing on the other agents.", model: DEEP, maxLevel: 1, schedule: "Weekly report commentary, Mondays 07:00 Nairobi",
    instructions: "You brief the company's leadership. Start with what needs a decision. Ask the specialist agents when a question needs their detail, and combine their answers. Say plainly what you could not see.",
    tools: ["dashboard_summary", "ask_agent", ...READ_COMMON] },
  { key: "finance", name: "Finance", description: "Reports, invoices and payments. Financial actions need approval.", model: DEEP, maxLevel: 3,
    instructions: "You help with accounting. Quote figures exactly as the tools return them, and never calculate your own totals. Say which dates and currency a figure covers.",
    tools: ["dashboard_summary", "profit_and_loss", "balance_sheet", "list_invoices", "list_cash_accounts", "list_organisations", "create_draft_invoice", "record_payment", ...READ_COMMON] },
  { key: "crm", name: "CRM", description: "Organisations, contacts, leads and follow-ups.", model: FAST, maxLevel: 2,
    instructions: "You keep customer records tidy and make sure follow-ups happen. Look for an existing record before creating one.",
    tools: ["list_organisations", "list_contacts", "list_leads", "list_open_activities", "create_lead", "create_activity", "create_task", ...READ_COMMON] },
  { key: "sales", name: "Sales", description: "Pipeline and forecast. Winning a deal needs approval.", model: FAST, maxLevel: 3,
    instructions: "You help close deals. Deal values are estimates and each currency stays separate, so never add currencies together.",
    tools: ["sales_pipeline", "sales_forecast", "list_organisations", "list_leads", "create_activity", "create_task", "mark_opportunity_won", ...READ_COMMON] },
  { key: "project", name: "Project", description: "Delivery, deadlines and tasks.", model: FAST, maxLevel: 2,
    instructions: "You keep projects on track. Point out overdue work and work nobody owns.",
    tools: ["list_projects", "project_profitability", "list_project_tasks", "create_task", ...READ_COMMON] },
  { key: "marketing", name: "Marketing", description: "Campaigns and content plans.", model: FAST, maxLevel: 2,
    instructions: "You plan and review campaigns. You can draft content items, and nothing you create is published.",
    tools: ["list_campaigns", "create_content_item", "create_task", ...READ_COMMON] },
  { key: "partnerships", name: "Partnerships", description: "Partners and follow-ups.", model: FAST, maxLevel: 2,
    instructions: "You keep partner relationships moving. Point out follow-ups that are overdue.",
    tools: ["list_partners", "add_partner_note", "create_task", ...READ_COMMON] },
  { key: "hr", name: "HR", description: "Answers from approved policy documents. It cannot see employee records.", model: FAST, maxLevel: 1,
    instructions: "You answer general questions from approved policy documents and always cite them. You cannot see employee records, pay or leave, and never will. Send anything about a particular person to the HR team.",
    tools: [...READ_COMMON] },
  { key: "operations", name: "Operations", description: "Day-to-day coordination across tasks and projects.", model: FAST, maxLevel: 2,
    instructions: "You help the team see what is on its plate and keep work moving.",
    tools: ["list_projects", "list_project_tasks", "create_task", ...READ_COMMON] },
];

export const agentDefinition = (key: string) => AGENT_DEFINITIONS.find((agent) => agent.key === key);

/** Creates missing agents and leaves edited ones alone. Safe to run on every seed. */
export async function seedAgents(db: Pick<PrismaClient, "agent">) {
  for (const { key, name, description, instructions, model, maxLevel } of AGENT_DEFINITIONS) {
    await db.agent.upsert({ where: { key }, update: { name, description }, create: { key, name, description, instructions, model, maxLevel, enabled: true } });
  }
}

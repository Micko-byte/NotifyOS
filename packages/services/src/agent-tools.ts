import type { PrismaClient } from "@prisma/client";
import { z, type ZodType } from "zod";
import { listActivities, createActivity, createLead, listContacts, listLeads, listOrganisations } from "./crm";
import { executiveDashboard } from "./dashboard";
import { searchDocuments } from "./documents";
import { embeddingsConfigured, openAiEmbedder } from "./embeddings";
import { badRequest } from "./errors";
import { createInvoice, listAccounts, listInvoices, recordPayment } from "./finance";
import { listCampaigns, createContent } from "./marketing";
import { formatMoney } from "./money";
import { addPartnerNote, listPartners } from "./partnerships";
import type { Permission } from "./permissions";
import { createTask, listProjects, listTasks, projectProfitability } from "./projects";
import type { AuthUser, AutonomyLevel } from "./rbac";
import { balanceSheet, endOfDay, profitAndLoss } from "./reports";
import { listBoard, moveOpportunity, salesForecast } from "./sales";
import * as S from "./schemas";

export type ToolContext = {
  db: PrismaClient;
  user: AuthUser;
  /** Asks another agent. Only the coordinating agent's run can use it, so agents cannot call each other in circles. */
  askAgent?: (key: string, question: string) => Promise<string>;
};

export type AgentTool = {
  name: string;
  description: string;
  /** 1 reads. 2 changes internal records. 3 is external or financial, and needs approval by someone else. */
  level: AutonomyLevel;
  permission: Permission;
  schema: ZodType;
  /** What the approver or the person confirming reads, so they never have to decode ids. */
  summarise?: (db: PrismaClient, args: never) => Promise<string>;
  run: (context: ToolContext, args: never) => Promise<unknown>;
};

function tool<T extends ZodType>(definition: Omit<AgentTool, "schema" | "run" | "summarise"> & {
  schema: T;
  summarise?: (db: PrismaClient, args: z.infer<T>) => Promise<string>;
  run: (context: ToolContext, args: z.infer<T>) => Promise<unknown>;
}): AgentTool {
  return definition as unknown as AgentTool;
}

// Plain strings, so the JSON schema the model sees is exact. Dates become Date objects only when a tool runs.
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine((value) => !Number.isNaN(Date.parse(value)), "Not a real date");
const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().min(1).max(max);
const none = z.object({}).strict();
const search = z.object({ q: z.string().trim().max(120).optional() }).strict();
const toDate = (value?: string) => (value ? new Date(`${value}T00:00:00.000Z`) : undefined);

export const AGENT_TOOLS: AgentTool[] = [
  // ---- Level 1: reads ------------------------------------------------------------------------------------------
  tool({ name: "dashboard_summary", description: "Company summary, limited to what the person may see. Financial figures come from posted journals.", level: 1, permission: "dashboard.read",
    schema: z.object({ period: z.enum(["month", "quarter", "year", "last12"]).optional() }).strict(),
    run: ({ db, user }, args) => executiveDashboard(db, user, args) }),
  tool({ name: "profit_and_loss", description: "Profit and loss from posted journals, in KES.", level: 1, permission: "finance.read",
    schema: z.object({ from: isoDate, to: isoDate }).strict(),
    run: ({ db }, args) => profitAndLoss(db, { from: toDate(args.from)!, to: endOfDay(toDate(args.to)!) }) }),
  tool({ name: "balance_sheet", description: "Balance sheet from posted journals, in KES.", level: 1, permission: "finance.read",
    schema: z.object({ to: isoDate }).strict(),
    run: ({ db }, args) => balanceSheet(db, { to: endOfDay(toDate(args.to)!) }) }),
  tool({ name: "list_invoices", description: "Search invoices by number or client, optionally by status.", level: 1, permission: "finance.read",
    schema: z.object({ q: z.string().trim().max(120).optional(), status: z.enum(["DRAFT", "PENDING_APPROVAL", "ISSUED", "PARTIALLY_PAID", "PAID", "VOID"]).optional() }).strict(),
    run: ({ db }, args) => listInvoices(db, args) }),
  tool({ name: "list_cash_accounts", description: "Cash and bank accounts that can receive a payment.", level: 1, permission: "finance.read", schema: none,
    run: async ({ db }) => (await listAccounts(db, { activeOnly: true })).filter((account) => account.isCash).map(({ id, code, name }) => ({ id, code, name })) }),
  tool({ name: "list_organisations", description: "Search organisations and clients.", level: 1, permission: "crm.read", schema: search, run: ({ db }, args) => listOrganisations(db, args) }),
  tool({ name: "list_contacts", description: "Search contacts.", level: 1, permission: "crm.read", schema: search, run: ({ db }, args) => listContacts(db, args) }),
  tool({ name: "list_leads", description: "Search leads.", level: 1, permission: "crm.read", schema: search, run: ({ db }, args) => listLeads(db, args) }),
  tool({ name: "list_open_activities", description: "Follow-ups that are not done yet.", level: 1, permission: "crm.read", schema: none, run: ({ db }) => listActivities(db, { open: true }) }),
  tool({ name: "sales_pipeline", description: "Open and recent deals by stage.", level: 1, permission: "sales.read", schema: none, run: ({ db }) => listBoard(db) }),
  tool({ name: "sales_forecast", description: "This quarter's forecast against targets. Each currency is separate.", level: 1, permission: "sales.read", schema: none, run: ({ db }) => salesForecast(db) }),
  tool({ name: "list_projects", description: "Projects, optionally by status.", level: 1, permission: "projects.read",
    schema: z.object({ status: z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"]).optional() }).strict(),
    run: ({ db }, args) => listProjects(db, args) }),
  tool({ name: "project_profitability", description: "Revenue, cost and margin of one project.", level: 1, permission: "projects.read",
    schema: z.object({ projectId: uuid }).strict(), run: ({ db }, args) => projectProfitability(db, args.projectId) }),
  tool({ name: "list_project_tasks", description: "Open tasks on one project.", level: 1, permission: "projects.read",
    schema: z.object({ projectId: uuid }).strict(), run: ({ db, user }, args) => listTasks(db, user, { projectId: args.projectId, openOnly: true }) }),
  tool({ name: "list_my_tasks", description: "Open tasks assigned to the person asking.", level: 1, permission: "tasks.read", schema: none,
    run: ({ db, user }) => listTasks(db, user, { assigneeId: user.id, openOnly: true }) }),
  tool({ name: "list_campaigns", description: "Marketing campaigns.", level: 1, permission: "marketing.read", schema: none, run: ({ db }) => listCampaigns(db) }),
  tool({ name: "list_partners", description: "Partners and their next follow-up.", level: 1, permission: "partnerships.read", schema: none, run: ({ db }) => listPartners(db) }),
  tool({ name: "search_documents", description: "Search documents approved for AI. Cite the title and page of whatever you use.", level: 1, permission: "documents.read",
    schema: z.object({ query: text(300) }).strict(),
    run: ({ db, user }, args) => searchDocuments(db, user, { query: args.query, limit: 5, forAgent: true }, embeddingsConfigured() ? openAiEmbedder() : undefined) }),
  tool({ name: "ask_agent", description: "Ask a specialist agent. It can only read, and only what the person asking may see.", level: 1, permission: "agents.use",
    schema: z.object({ agent: z.enum(["finance", "crm", "sales", "project", "marketing", "partnerships", "hr", "operations"]), question: text(2000) }).strict(),
    run: async ({ askAgent }, args) => {
      if (!askAgent) throw badRequest("Specialist agents cannot ask other agents");
      return { answer: await askAgent(args.agent, args.question) };
    } }),

  // ---- Level 2: internal changes -------------------------------------------------------------------------------
  tool({ name: "create_task", description: "Create a task, optionally on a project. It goes to the person asking unless you name someone else.", level: 2, permission: "tasks.write",
    schema: z.object({ title: text(200), description: z.string().trim().max(2000).optional(), projectId: uuid.optional(), assigneeId: uuid.optional(), dueDate: isoDate.optional() }).strict(),
    summarise: async (_db, args) => `Create the task "${args.title}"${args.dueDate ? `, due ${args.dueDate}` : ""}.`,
    run: async ({ db, user }, args) => { const { id, title } = await createTask(db, user, { ...args, assigneeId: args.assigneeId ?? user.id, dueDate: toDate(args.dueDate) }); return { id, title }; } }),
  tool({ name: "create_lead", description: "Create a lead. Refused if it looks like a duplicate.", level: 2, permission: "crm.write",
    schema: z.object({ name: text(200), company: z.string().trim().max(200).optional(), email: z.string().email().max(254).optional(), phone: z.string().trim().max(40).optional(), source: z.string().trim().max(80).optional(), notes: z.string().trim().max(2000).optional() }).strict(),
    summarise: async (_db, args) => `Create the lead "${args.name}"${args.company ? ` at ${args.company}` : ""}.`,
    run: async ({ db, user }, args) => { const { id, name } = await createLead(db, user, args); return { id, name }; } }),
  tool({ name: "create_activity", description: "Log a call, meeting, note or follow-up against an organisation, lead or deal. This records it and contacts nobody.", level: 2, permission: "crm.write",
    schema: z.object({ type: z.enum(["CALL", "EMAIL", "MEETING", "NOTE", "TASK"]), subject: text(200), body: z.string().trim().max(2000).optional(), dueAt: isoDate.optional(), organisationId: uuid.optional(), leadId: uuid.optional(), opportunityId: uuid.optional() }).strict(),
    summarise: async (_db, args) => `Log a ${args.type.toLowerCase()}: "${args.subject}".`,
    run: async ({ db, user }, args) => { const { id, subject } = await createActivity(db, user, { ...args, dueAt: toDate(args.dueAt) }); return { id, subject }; } }),
  tool({ name: "add_partner_note", description: "Add a note to a partner, and optionally set the next follow-up.", level: 2, permission: "partnerships.write",
    schema: z.object({ partnerId: uuid, body: text(2000), nextFollowUpAt: isoDate.optional() }).strict(),
    summarise: async (db, args) => `Add a note to ${(await db.partner.findUnique({ where: { id: args.partnerId }, select: { name: true } }))?.name ?? "a partner"}.`,
    run: async ({ db, user }, args) => { await addPartnerNote(db, user, args.partnerId, { body: args.body, nextFollowUpAt: toDate(args.nextFollowUpAt) }); return { saved: true }; } }),
  tool({ name: "create_content_item", description: "Add an item to the content plan. Nothing is published.", level: 2, permission: "marketing.write",
    schema: z.object({ title: text(200), campaignId: uuid.optional(), channel: z.string().trim().max(80).optional(), publishDate: isoDate.optional() }).strict(),
    summarise: async (_db, args) => `Add "${args.title}" to the content plan.`,
    run: async ({ db, user }, args) => { const { id, title } = await createContent(db, user, { ...args, publishDate: toDate(args.publishDate) }); return { id, title }; } }),

  // ---- Level 3: financial, always through approval ---------------------------------------------------------------
  tool({ name: "create_draft_invoice", description: "Prepare a draft invoice. Needs approval by someone else, and is not issued by this.", level: 3, permission: "finance.write",
    schema: z.object({ organisationId: uuid, currency: S.currency.optional(), dueAt: isoDate.optional(), items: z.array(z.object({ description: text(500), quantity: S.quantity, unitPrice: S.money, taxCode: text(20) }).strict()).min(1).max(50) }).strict(),
    summarise: async (db, args) => {
      const organisation = await db.organisation.findUnique({ where: { id: args.organisationId }, select: { name: true } });
      return `Create a draft invoice to ${organisation?.name ?? "an organisation"} in ${args.currency ?? "KES"}: ${args.items.map((item) => `${item.quantity} x ${item.description} at ${item.unitPrice}`).join("; ")}.`;
    },
    run: async ({ db, user }, args) => { const { id, number } = await createInvoice(db, user, { ...args, dueAt: toDate(args.dueAt) }); return { id, number }; } }),
  tool({ name: "record_payment", description: "Record money received against an issued invoice. Posts to the ledger, and needs approval by someone else.", level: 3, permission: "finance.write",
    schema: z.object({ invoiceId: uuid, amount: S.money, date: isoDate, bankAccountId: uuid, reference: z.string().trim().max(120).optional() }).strict(),
    summarise: async (db, args) => {
      const invoice = await db.invoice.findUnique({ where: { id: args.invoiceId }, select: { number: true, currency: true } });
      const account = await db.account.findUnique({ where: { id: args.bankAccountId }, select: { name: true } });
      return `Record a payment of ${formatMoney(args.amount, invoice?.currency ?? "KES")} against invoice ${invoice?.number ?? "unknown"}, dated ${args.date}, into ${account?.name ?? "an account"}.`;
    },
    run: async ({ db, user }, args) => {
      const payment = await recordPayment(db, user, { invoiceId: args.invoiceId, amount: args.amount, date: toDate(args.date)!, bankAccountId: args.bankAccountId, providerRef: args.reference });
      return { id: (payment as { id: string }).id };
    } }),
  tool({ name: "mark_opportunity_won", description: "Mark a deal as won. This activates the client and creates the project and an invoice, and needs approval by someone else.", level: 3, permission: "sales.write",
    schema: z.object({ opportunityId: uuid }).strict(),
    summarise: async (db, args) => `Mark the deal "${(await db.opportunity.findUnique({ where: { id: args.opportunityId }, select: { title: true } }))?.title ?? "unknown"}" as won. This creates its project and invoice.`,
    run: async ({ db, user }, args) => { const { id, stage } = await moveOpportunity(db, user, args.opportunityId, { stage: "WON" }); return { id, stage }; } }),
];

const BY_NAME = new Map(AGENT_TOOLS.map((item) => [item.name, item]));
export const findTool = (name: string) => BY_NAME.get(name);

export function toolJsonSchema(item: AgentTool) {
  const { $schema: _unused, ...schema } = z.toJSONSchema(item.schema) as Record<string, unknown>;
  return schema;
}

import Decimal from "decimal.js";
import type { OppStage, Prisma, PrismaClient, ProposalStatus, QuotationStatus } from "@prisma/client";
import { invoiceTotals, type InvoiceItem } from "./accounting";
import { requestApproval } from "./approvals";
import { audit } from "./audit";
import { badRequest, conflict, notFound } from "./errors";
import { formatMoney } from "./money";
import { nextDocumentNumber } from "./numbering";
import { DEFAULT_CURRENCY } from "./reference-data";
import type { AuthUser } from "./rbac";
import { emitWorkflow } from "./workflow-events";

export const STAGES: OppStage[] = ["NEW", "QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"];
const OPEN_STAGES: OppStage[] = ["NEW", "QUALIFIED", "PROPOSAL", "NEGOTIATION"];
const STAGE_PROBABILITY: Record<OppStage, number> = { NEW: 10, QUALIFIED: 25, PROPOSAL: 50, NEGOTIATION: 75, WON: 100, LOST: 0 };
// Closed deals stay on the board this long.
const BOARD_CLOSED_DAYS = 90;

// ---- Opportunities -------------------------------------------------------------------------------------------

export type OpportunityInput = {
  organisationId: string; contactId?: string | null; title: string; value: string; currency?: string;
  probability?: number; expectedCloseDate?: Date | null; ownerId?: string | null;
};

export async function createOpportunity(db: PrismaClient, actor: AuthUser, input: OpportunityInput) {
  const organisation = await db.organisation.findFirst({ where: { id: input.organisationId, archivedAt: null }, select: { id: true } });
  if (!organisation) throw badRequest("That organisation does not exist or is archived");
  return db.$transaction(async (tx) => {
    const created = await tx.opportunity.create({
      data: { ...input, currency: input.currency ?? DEFAULT_CURRENCY, ownerId: input.ownerId ?? actor.id, probability: input.probability ?? STAGE_PROBABILITY.NEW },
    });
    await audit(tx, { actorId: actor.id, action: "opportunity.create", entity: "Opportunity", entityId: created.id });
    return created;
  });
}

export async function updateOpportunity(db: PrismaClient, actor: AuthUser, id: string, input: Partial<OpportunityInput>) {
  const existing = await db.opportunity.findUnique({ where: { id } });
  if (!existing) throw notFound("Opportunity not found");
  // The invoice was built from these figures, so they are frozen once the deal is won.
  if (existing.stage === "WON") throw conflict("A won deal cannot be edited");
  return db.$transaction(async (tx) => {
    const updated = await tx.opportunity.update({ where: { id }, data: input });
    await audit(tx, { actorId: actor.id, action: "opportunity.update", entity: "Opportunity", entityId: id, meta: { fields: Object.keys(input) } });
    return updated;
  });
}

export async function listBoard(db: PrismaClient) {
  const closedSince = new Date(Date.now() - BOARD_CLOSED_DAYS * 86400000);
  return db.opportunity.findMany({
    where: { OR: [{ stage: { in: OPEN_STAGES } }, { closedAt: { gte: closedSince } }] },
    orderBy: { updatedAt: "desc" }, take: 500,
    include: { organisation: { select: { id: true, name: true } }, owner: { select: { email: true, name: true } } },
  });
}

export async function getOpportunity(db: PrismaClient, id: string) {
  const opportunity = await db.opportunity.findUnique({
    where: { id },
    include: {
      organisation: { select: { id: true, name: true, isClient: true } },
      contact: { select: { id: true, name: true, email: true } },
      owner: { select: { email: true, name: true } },
      project: { select: { id: true, name: true, status: true } },
      invoice: { select: { id: true, number: true, status: true, total: true, currency: true } },
      activities: { orderBy: { createdAt: "desc" }, take: 50, include: { createdBy: { select: { email: true, name: true } } } },
      proposals: { orderBy: { createdAt: "desc" } },
      quotations: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!opportunity) throw notFound("Opportunity not found");
  return opportunity;
}

export async function moveOpportunity(db: PrismaClient, actor: AuthUser, id: string, input: { stage: OppStage; expectedStage?: OppStage; lostReason?: string | null }) {
  const opportunity = await db.opportunity.findUnique({ where: { id } });
  if (!opportunity) throw notFound("Opportunity not found");
  if (input.expectedStage && input.expectedStage !== opportunity.stage) throw conflict("Someone else has moved this deal. Refresh and try again");
  if (opportunity.stage === input.stage) return opportunity;
  // Reopening a won deal would orphan its project and invoice. Corrections go through the invoice in Finance.
  if (opportunity.stage === "WON") throw conflict("A won deal cannot be moved");
  if (input.stage === "LOST" && !input.lostReason?.trim()) throw badRequest("Give a reason for losing this deal");
  if (input.stage === "WON") return winOpportunity(db, actor, id);

  return db.$transaction(async (tx) => {
    const closing = input.stage === "LOST";
    const moved = await tx.opportunity.updateMany({
      where: { id, stage: opportunity.stage },
      data: { stage: input.stage, probability: STAGE_PROBABILITY[input.stage], lostReason: closing ? input.lostReason!.trim() : null, closedAt: closing ? new Date() : null },
    });
    if (moved.count !== 1) throw conflict("Someone else has moved this deal. Refresh and try again");
    await audit(tx, { actorId: actor.id, action: "opportunity.stage_change", entity: "Opportunity", entityId: id, meta: { from: opportunity.stage, to: input.stage } });
    return tx.opportunity.findUniqueOrThrow({ where: { id } });
  });
}

/**
 * Winning a deal does four things or none: marks the deal won, activates the client, creates the project, and creates
 * an invoice that cannot be issued until someone other than the requester approves it.
 */
async function winOpportunity(db: PrismaClient, actor: AuthUser, id: string) {
  const opportunity = await db.opportunity.findUniqueOrThrow({
    where: { id },
    include: {
      organisation: true,
      quotations: { where: { status: "ACCEPTED" }, include: { items: { orderBy: { position: "asc" } } }, orderBy: { decidedAt: "desc" }, take: 1 },
    },
  });
  if (opportunity.organisation.archivedAt) throw conflict("This organisation is archived. Restore it before winning the deal");
  if (new Decimal(opportunity.value.toString()).lte(0) && opportunity.quotations.length === 0) throw badRequest("Set the deal value before marking it as won");

  const quotation = opportunity.quotations[0];
  let lines: (InvoiceItem & { description: string; discount: string })[];
  if (quotation) {
    lines = quotation.items.map((item) => ({
      description: item.description, quantity: item.quantity.toString(), unitPrice: item.unitPrice.toString(), discount: item.discount.toString(), taxRate: item.taxRate.toString(),
    }));
  } else {
    const defaultTax = await db.taxRate.findFirst({ where: { isDefault: true, active: true } });
    if (!defaultTax) throw conflict("No default tax rate is configured, so the invoice cannot be calculated");
    lines = [{ description: opportunity.title, quantity: "1", unitPrice: opportunity.value.toString(), discount: "0", taxRate: defaultTax.rate.toString() }];
  }
  const totals = invoiceTotals(lines);
  const currency = quotation?.currency ?? opportunity.currency;

  return db.$transaction(async (tx) => {
    const now = new Date();
    const moved = await tx.opportunity.updateMany({
      where: { id, stage: opportunity.stage },
      data: { stage: "WON", probability: STAGE_PROBABILITY.WON, lostReason: null, closedAt: now },
    });
    if (moved.count !== 1) throw conflict("Someone else has moved this deal. Refresh and try again");

    await tx.organisation.update({
      where: { id: opportunity.organisationId },
      data: { isClient: true, clientSince: opportunity.organisation.clientSince ?? now },
    });
    const project = await tx.project.create({
      data: { name: opportunity.title, organisationId: opportunity.organisationId, opportunityId: id, ownerId: opportunity.ownerId ?? actor.id },
    });
    const number = await nextDocumentNumber(tx, "INV", now);
    const invoice = await tx.invoice.create({
      data: {
        number, organisationId: opportunity.organisationId, opportunityId: id, projectId: project.id, status: "PENDING_APPROVAL", currency, createdById: actor.id,
        subtotal: totals.subtotal.toFixed(2), tax: totals.tax.toFixed(2), total: totals.total.toFixed(2),
        items: { create: lines.map((line, position) => ({ ...line, position })) },
      },
    });
    await requestApproval(tx, {
      action: "invoice.issue", entityType: "Invoice", entityId: invoice.id, requestedBy: actor.id,
      summary: `Issue invoice ${number} to ${opportunity.organisation.name} for ${formatMoney(totals.total.toFixed(2), currency)}.`,
      payload: { number, total: totals.total.toFixed(2), currency, organisation: opportunity.organisation.name, opportunityId: id },
    });
    await audit(tx, {
      actorId: actor.id, action: "opportunity.won", entity: "Opportunity", entityId: id,
      meta: { from: opportunity.stage, projectId: project.id, invoiceId: invoice.id, invoiceNumber: number, fromQuotation: quotation?.number ?? null },
    });
    await emitWorkflow(tx, { type: "opportunity_won", key: `opportunity_won:${id}`, payload: { opportunityId: id } });
    return tx.opportunity.findUniqueOrThrow({ where: { id } });
  });
}

// ---- Proposals -----------------------------------------------------------------------------------------------

const PROPOSAL_MOVES: Record<ProposalStatus, ProposalStatus[]> = { DRAFT: ["SENT"], SENT: ["ACCEPTED", "REJECTED"], ACCEPTED: [], REJECTED: [] };

export async function listProposals(db: PrismaClient) {
  return db.proposal.findMany({
    orderBy: { updatedAt: "desc" }, take: 200,
    include: { opportunity: { select: { id: true, title: true, organisation: { select: { name: true } } } }, createdBy: { select: { email: true, name: true } } },
  });
}

async function assertOpenDeal(db: Pick<PrismaClient, "opportunity">, opportunityId: string) {
  const opportunity = await db.opportunity.findUnique({ where: { id: opportunityId }, select: { stage: true, currency: true } });
  if (!opportunity) throw badRequest("That opportunity does not exist");
  if (!OPEN_STAGES.includes(opportunity.stage)) throw conflict("This deal is closed");
  return opportunity;
}

export async function createProposal(db: PrismaClient, actor: AuthUser, input: { opportunityId: string; title: string; content: string }) {
  await assertOpenDeal(db, input.opportunityId);
  return db.$transaction(async (tx) => {
    const created = await tx.proposal.create({ data: { ...input, createdById: actor.id } });
    await audit(tx, { actorId: actor.id, action: "proposal.create", entity: "Proposal", entityId: created.id });
    return created;
  });
}

export async function updateProposal(db: PrismaClient, actor: AuthUser, id: string, input: { title?: string; content?: string; status?: ProposalStatus }) {
  const proposal = await db.proposal.findUnique({ where: { id } });
  if (!proposal) throw notFound("Proposal not found");
  if ((input.title !== undefined || input.content !== undefined) && proposal.status !== "DRAFT") throw conflict("Only a draft proposal can be edited");
  if (input.status && input.status !== proposal.status && !PROPOSAL_MOVES[proposal.status].includes(input.status)) {
    throw conflict(`A ${proposal.status.toLowerCase()} proposal cannot become ${input.status.toLowerCase()}`);
  }
  const now = new Date();
  return db.$transaction(async (tx) => {
    const updated = await tx.proposal.update({
      where: { id },
      data: {
        ...input,
        ...(input.status === "SENT" ? { sentAt: now } : {}),
        ...(input.status === "ACCEPTED" || input.status === "REJECTED" ? { decidedAt: now } : {}),
      },
    });
    await audit(tx, { actorId: actor.id, action: "proposal.update", entity: "Proposal", entityId: id, meta: { status: input.status ?? null } });
    return updated;
  });
}

// ---- Quotations ----------------------------------------------------------------------------------------------

const QUOTATION_MOVES: Record<QuotationStatus, QuotationStatus[]> = { DRAFT: ["SENT"], SENT: ["ACCEPTED", "REJECTED"], ACCEPTED: [], REJECTED: [] };

export type QuotationItemInput = { description: string; quantity: string; unitPrice: string; discount?: string; taxCode: string };

export async function listQuotations(db: PrismaClient) {
  return db.quotation.findMany({
    orderBy: { createdAt: "desc" }, take: 200,
    include: { opportunity: { select: { id: true, title: true, organisation: { select: { name: true } } } }, items: { orderBy: { position: "asc" } } },
  });
}

export async function createQuotation(db: PrismaClient, actor: AuthUser, input: { opportunityId: string; currency?: string; validUntil?: Date | null; items: QuotationItemInput[] }) {
  const opportunity = await assertOpenDeal(db, input.opportunityId);
  const codes = [...new Set(input.items.map((item) => item.taxCode))];
  const rates = await db.taxRate.findMany({ where: { code: { in: codes }, active: true } });
  if (rates.length !== codes.length) throw badRequest("Unknown or inactive tax rate");
  const rateOf = new Map(rates.map((rate) => [rate.code, rate.rate.toString()]));
  const lines = input.items.map((item) => ({
    description: item.description, quantity: item.quantity, unitPrice: item.unitPrice, discount: item.discount ?? "0", taxRate: rateOf.get(item.taxCode)!,
  }));
  // Totals are always worked out here, never taken from the client.
  const totals = invoiceTotals(lines);

  return db.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, "QUO");
    const created = await tx.quotation.create({
      data: {
        number, opportunityId: input.opportunityId, currency: input.currency ?? opportunity.currency, validUntil: input.validUntil, createdById: actor.id,
        subtotal: totals.subtotal.toFixed(2), tax: totals.tax.toFixed(2), total: totals.total.toFixed(2),
        items: { create: lines.map((line, position) => ({ ...line, position })) },
      },
    });
    await audit(tx, { actorId: actor.id, action: "quotation.create", entity: "Quotation", entityId: created.id, meta: { number } });
    return created;
  });
}

export async function setQuotationStatus(db: PrismaClient, actor: AuthUser, id: string, status: QuotationStatus) {
  const quotation = await db.quotation.findUnique({ where: { id } });
  if (!quotation) throw notFound("Quotation not found");
  if (!QUOTATION_MOVES[quotation.status].includes(status)) throw conflict(`A ${quotation.status.toLowerCase()} quotation cannot become ${status.toLowerCase()}`);
  if (status === "ACCEPTED") {
    await assertOpenDeal(db, quotation.opportunityId);
    const other = await db.quotation.count({ where: { opportunityId: quotation.opportunityId, status: "ACCEPTED", id: { not: id } } });
    if (other > 0) throw conflict("Another quotation on this deal is already accepted");
  }
  const now = new Date();
  return db.$transaction(async (tx) => {
    const moved = await tx.quotation.updateMany({
      where: { id, status: quotation.status },
      data: { status, ...(status === "SENT" ? { sentAt: now } : { decidedAt: now }) },
    });
    if (moved.count !== 1) throw conflict("Someone else has changed this quotation. Refresh and try again");
    await audit(tx, { actorId: actor.id, action: "quotation.status_change", entity: "Quotation", entityId: id, meta: { from: quotation.status, to: status } });
    return tx.quotation.findUniqueOrThrow({ where: { id } });
  });
}

export async function deleteDraftQuotation(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const deleted = await tx.quotation.deleteMany({ where: { id, status: "DRAFT" } });
    if (deleted.count !== 1) throw conflict("Only a draft quotation can be deleted");
    await audit(tx, { actorId: actor.id, action: "quotation.delete", entity: "Quotation", entityId: id });
  });
}

// ---- Targets and forecast ------------------------------------------------------------------------------------

export async function listTargets(db: PrismaClient) {
  return db.salesTarget.findMany({ orderBy: { periodStart: "desc" }, take: 100, include: { owner: { select: { email: true, name: true } } } });
}

export async function createTarget(db: PrismaClient, actor: AuthUser, input: { name: string; ownerId?: string | null; periodStart: Date; periodEnd: Date; amount: string; currency?: string }) {
  if (input.periodEnd < input.periodStart) throw badRequest("The period must end after it starts");
  return db.$transaction(async (tx) => {
    const created = await tx.salesTarget.create({ data: { ...input, currency: input.currency ?? DEFAULT_CURRENCY } });
    await audit(tx, { actorId: actor.id, action: "sales_target.create", entity: "SalesTarget", entityId: created.id });
    return created;
  });
}

export async function deleteTarget(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const deleted = await tx.salesTarget.deleteMany({ where: { id } });
    if (deleted.count !== 1) throw notFound("Target not found");
    await audit(tx, { actorId: actor.id, action: "sales_target.delete", entity: "SalesTarget", entityId: id });
  });
}

export function currentQuarter(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 0, 23, 59, 59, 999));
  return { start, end };
}

/**
 * Pipeline figures per currency, using Decimal throughout. They are not converted to one currency because exchange
 * rates arrive with Finance in Phase 4. Weighted value is value x probability. Pipeline counts every open deal; won and
 * target cover the chosen period.
 */
export async function salesForecast(db: PrismaClient, period = currentQuarter()) {
  const [open, won, targets] = await Promise.all([
    db.opportunity.findMany({ where: { stage: { in: OPEN_STAGES } }, select: { stage: true, value: true, probability: true, currency: true } }),
    db.opportunity.findMany({ where: { stage: "WON", closedAt: { gte: period.start, lte: period.end } }, select: { value: true, currency: true } }),
    db.salesTarget.findMany({ where: { ownerId: null, periodStart: { lte: period.end }, periodEnd: { gte: period.start } }, select: { amount: true, currency: true } }),
  ]);
  const zero = new Decimal(0);
  const currencies = [...new Set([...open, ...won, ...targets].map((row) => row.currency))].sort();
  const rows = currencies.map((currency) => {
    const openHere = open.filter((row) => row.currency === currency);
    const stages = OPEN_STAGES.map((stage) => {
      const deals = openHere.filter((row) => row.stage === stage);
      return {
        stage, count: deals.length,
        value: deals.reduce((sum, row) => sum.plus(row.value.toString()), zero).toFixed(2),
        weighted: deals.reduce((sum, row) => sum.plus(new Decimal(row.value.toString()).mul(row.probability).div(100)), zero).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      };
    });
    const pipeline = stages.reduce((sum, stage) => sum.plus(stage.value), zero);
    const weighted = stages.reduce((sum, stage) => sum.plus(stage.weighted), zero);
    const wonTotal = won.filter((row) => row.currency === currency).reduce((sum, row) => sum.plus(row.value.toString()), zero);
    const target = targets.filter((row) => row.currency === currency).reduce((sum, row) => sum.plus(row.amount.toString()), zero);
    return {
      currency, stages, pipeline: pipeline.toFixed(2), weighted: weighted.toFixed(2), won: wonTotal.toFixed(2),
      target: target.gt(0) ? target.toFixed(2) : null,
      projected: wonTotal.plus(weighted).toFixed(2),
      attainmentPercent: target.gt(0) ? wonTotal.div(target).mul(100).toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toNumber() : null,
    };
  });
  return { period: { start: period.start, end: period.end }, rows };
}

export async function salesReferenceData(db: PrismaClient) {
  const [currencies, taxRates, organisations] = await Promise.all([
    db.currency.findMany({ orderBy: { code: "asc" } }),
    db.taxRate.findMany({ where: { active: true }, orderBy: [{ isDefault: "desc" }, { code: "asc" }] }),
    db.organisation.findMany({ where: { archivedAt: null }, orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true } }),
  ]);
  return { currencies, taxRates, organisations };
}

export function openOpportunityOptions(db: PrismaClient) {
  return db.opportunity.findMany({
    where: { stage: { in: OPEN_STAGES } }, orderBy: { updatedAt: "desc" }, take: 500,
    select: { id: true, title: true, currency: true, organisation: { select: { name: true } } },
  });
}

export type BoardRow = Prisma.PromiseReturnType<typeof listBoard>[number];

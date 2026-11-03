import type { CampaignStatus, ContentStatus, PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest, conflict, notFound } from "./errors";
import { dec } from "./ledger";
import type { AuthUser } from "./rbac";

const person = { select: { id: true, email: true, name: true } } as const;

export type CampaignInput = {
  name: string; channel?: string | null; status?: CampaignStatus; startDate?: Date | null; endDate?: Date | null; budget?: string | null; leadTarget?: number | null; goal?: string | null; ownerId?: string | null;
};

export function listCampaigns(db: PrismaClient) {
  return db.campaign.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { owner: person, _count: { select: { leads: true, content: true } } } });
}

export async function createCampaign(db: PrismaClient, actor: AuthUser, input: CampaignInput) {
  if (input.startDate && input.endDate && input.endDate < input.startDate) throw badRequest("A campaign must end after it starts");
  return db.$transaction(async (tx) => {
    const created = await tx.campaign.create({ data: { ...input, ownerId: input.ownerId ?? actor.id } });
    await audit(tx, { actorId: actor.id, action: "campaign.create", entity: "Campaign", entityId: created.id });
    return created;
  });
}

export async function updateCampaign(db: PrismaClient, actor: AuthUser, id: string, input: Partial<CampaignInput>) {
  return db.$transaction(async (tx) => {
    const updated = await tx.campaign.updateMany({ where: { id }, data: input });
    if (updated.count !== 1) throw notFound("Campaign not found");
    await audit(tx, { actorId: actor.id, action: "campaign.update", entity: "Campaign", entityId: id, meta: { fields: Object.keys(input) } });
    return tx.campaign.findUniqueOrThrow({ where: { id } });
  });
}

/**
 * Results come from real records: leads tagged to the campaign, the deals they became, and posted expenses tagged to it.
 * Won value is in KES only: a deal in another currency is counted but not added, because deals carry no exchange rate.
 */
export async function getCampaign(db: PrismaClient, id: string) {
  const campaign = await db.campaign.findUnique({
    where: { id },
    include: {
      owner: person,
      content: { orderBy: { publishDate: "asc" } },
      leads: { select: { id: true, name: true, company: true, status: true, convertedOpportunity: { select: { id: true, title: true, stage: true, value: true, currency: true } } }, orderBy: { createdAt: "desc" } },
      expenses: { select: { journalEntryId: true, accountId: true } },
    },
  });
  if (!campaign) throw notFound("Campaign not found");
  const lines = await db.journalLine.findMany({
    where: { entryId: { in: campaign.expenses.map((e) => e.journalEntryId) }, entry: { status: "POSTED", reversedBy: null } },
    select: { entryId: true, accountId: true, debit: true },
  });
  const accountOf = new Map(campaign.expenses.map((e) => [e.journalEntryId, e.accountId]));
  const spend = lines.filter((line) => accountOf.get(line.entryId) === line.accountId).reduce((sum, line) => sum.plus(line.debit.toString()), dec(0));
  const won = campaign.leads.map((lead) => lead.convertedOpportunity).filter((deal) => deal?.stage === "WON");
  const wonKes = won.filter((deal) => deal!.currency === "KES").reduce((sum, deal) => sum.plus(deal!.value.toString()), dec(0));
  const { expenses: _expenses, ...rest } = campaign;
  return {
    ...rest,
    results: {
      leads: campaign.leads.length,
      converted: campaign.leads.filter((lead) => lead.status === "CONVERTED").length,
      wonDeals: won.length,
      wonValueKes: wonKes.toFixed(2),
      wonOtherCurrency: won.length - won.filter((deal) => deal!.currency === "KES").length,
      spend: spend.toFixed(2),
      budgetRemaining: campaign.budget ? dec(campaign.budget).minus(spend).toFixed(2) : null,
    },
  };
}

// ---- Content calendar ------------------------------------------------------------------------------------------

export type ContentInput = { title: string; campaignId?: string | null; channel?: string | null; status?: ContentStatus; publishDate?: Date | null; url?: string | null; ownerId?: string | null };

export function listContent(db: PrismaClient) {
  return db.contentItem.findMany({
    orderBy: [{ publishDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], take: 300,
    include: { campaign: { select: { id: true, name: true } }, owner: person },
  });
}

export async function createContent(db: PrismaClient, actor: AuthUser, input: ContentInput) {
  if (input.campaignId && !await db.campaign.findUnique({ where: { id: input.campaignId }, select: { id: true } })) throw badRequest("That campaign does not exist");
  return db.$transaction(async (tx) => {
    const created = await tx.contentItem.create({ data: { ...input, ownerId: input.ownerId ?? actor.id } });
    await audit(tx, { actorId: actor.id, action: "content.create", entity: "ContentItem", entityId: created.id });
    return created;
  });
}

export async function updateContent(db: PrismaClient, actor: AuthUser, id: string, input: Partial<ContentInput>) {
  if (input.status === "SCHEDULED" || input.status === "PUBLISHED") {
    const existing = await db.contentItem.findUnique({ where: { id }, select: { publishDate: true } });
    if (!existing) throw notFound("Content not found");
    if (!(input.publishDate ?? existing.publishDate)) throw conflict("Set a publish date first");
  }
  return db.$transaction(async (tx) => {
    const updated = await tx.contentItem.updateMany({ where: { id }, data: input });
    if (updated.count !== 1) throw notFound("Content not found");
    await audit(tx, { actorId: actor.id, action: "content.update", entity: "ContentItem", entityId: id, meta: { fields: Object.keys(input) } });
    return tx.contentItem.findUniqueOrThrow({ where: { id } });
  });
}

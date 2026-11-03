import type { PartnerStatus, PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { companyKey } from "./crm";
import { badRequest, conflict, notFound } from "./errors";
import type { AuthUser } from "./rbac";

const person = { select: { id: true, email: true, name: true } } as const;

export type PartnerInput = {
  name: string; type?: string | null; status?: PartnerStatus; contactName?: string | null; email?: string | null; phone?: string | null;
  website?: string | null; notes?: string | null; nextFollowUpAt?: Date | null; ownerId?: string | null;
};

export function listPartners(db: PrismaClient) {
  return db.partner.findMany({
    where: { archivedAt: null }, orderBy: [{ nextFollowUpAt: { sort: "asc", nulls: "last" } }, { name: "asc" }], take: 300,
    include: { owner: person, _count: { select: { agreements: true } } },
  });
}

export async function getPartner(db: PrismaClient, id: string) {
  const partner = await db.partner.findFirst({
    where: { id, archivedAt: null },
    include: { owner: person, agreements: { orderBy: { createdAt: "desc" } }, notesLog: { orderBy: { createdAt: "desc" }, take: 100, include: { createdBy: person } } },
  });
  if (!partner) throw notFound("Partner not found");
  return partner;
}

export async function createPartner(db: PrismaClient, actor: AuthUser, input: PartnerInput) {
  const nameKey = companyKey(input.name);
  if (await db.partner.findFirst({ where: { nameKey, archivedAt: null }, select: { id: true } })) throw conflict("A partner with this name already exists");
  return db.$transaction(async (tx) => {
    const created = await tx.partner.create({ data: { ...input, nameKey, ownerId: input.ownerId ?? actor.id } });
    await audit(tx, { actorId: actor.id, action: "partner.create", entity: "Partner", entityId: created.id });
    return created;
  });
}

export async function updatePartner(db: PrismaClient, actor: AuthUser, id: string, input: Partial<PartnerInput>) {
  return db.$transaction(async (tx) => {
    const updated = await tx.partner.updateMany({ where: { id, archivedAt: null }, data: { ...input, ...(input.name ? { nameKey: companyKey(input.name) } : {}) } });
    if (updated.count !== 1) throw notFound("Partner not found");
    await audit(tx, { actorId: actor.id, action: "partner.update", entity: "Partner", entityId: id, meta: { fields: Object.keys(input) } });
    return tx.partner.findUniqueOrThrow({ where: { id } });
  });
}

export async function archivePartner(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const archived = await tx.partner.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } });
    if (archived.count !== 1) throw notFound("Partner not found");
    await audit(tx, { actorId: actor.id, action: "partner.archive", entity: "Partner", entityId: id });
  });
}

export async function addPartnerNote(db: PrismaClient, actor: AuthUser, partnerId: string, input: { body: string; nextFollowUpAt?: Date | null }) {
  return db.$transaction(async (tx) => {
    const partner = await tx.partner.findFirst({ where: { id: partnerId, archivedAt: null }, select: { id: true } });
    if (!partner) throw notFound("Partner not found");
    const note = await tx.partnerNote.create({ data: { partnerId, body: input.body, createdById: actor.id } });
    // A follow-up date moves only when one is given, so logging a note cannot quietly clear it.
    if (input.nextFollowUpAt !== undefined) await tx.partner.update({ where: { id: partnerId }, data: { nextFollowUpAt: input.nextFollowUpAt } });
    await audit(tx, { actorId: actor.id, action: "partner.note", entity: "Partner", entityId: partnerId });
    return note;
  });
}

export async function addAgreement(db: PrismaClient, actor: AuthUser, partnerId: string, input: { title: string; startDate?: Date | null; endDate?: Date | null; commissionRate?: string | null; terms?: string | null }) {
  if (input.startDate && input.endDate && input.endDate < input.startDate) throw badRequest("An agreement must end after it starts");
  if (!await db.partner.findFirst({ where: { id: partnerId, archivedAt: null }, select: { id: true } })) throw notFound("Partner not found");
  return db.$transaction(async (tx) => {
    const created = await tx.partnerAgreement.create({ data: { ...input, partnerId } });
    await audit(tx, { actorId: actor.id, action: "partner.agreement", entity: "Partner", entityId: partnerId });
    return created;
  });
}

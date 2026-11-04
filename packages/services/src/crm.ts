import type { ActivityType, LeadStatus, Prisma, PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { DEFAULT_CURRENCY } from "./reference-data";
import type { AuthUser } from "./rbac";
import { escapeLike } from "./search";
import { emitWorkflow } from "./workflow-events";

export const PAGE_SIZE = 50;

// ---- Normalising for duplicate detection ---------------------------------------------------------------------

const COMPANY_SUFFIXES = /\b(limited|ltd|plc|inc|incorporated|llc|llp|company|co|corporation|corp|group)\b/g;

/** "Acme (K) Ltd." and "ACME K Limited" both become "acme k". */
export function companyKey(name: string) {
  const key = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ");
  const withoutSuffix = key.replace(COMPANY_SUFFIXES, " ").replace(/\s+/g, " ").trim();
  return withoutSuffix || key.replace(/\s+/g, " ").trim();
}

/** Kenyan numbers in any common form become 2547XXXXXXXX. Other numbers keep their digits. */
export function phoneKey(phone?: string | null) {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10 && digits.startsWith("0")) return `254${digits.slice(1)}`;
  if (digits.length === 9 && /^[17]/.test(digits)) return `254${digits}`;
  return digits;
}

export function domainKey(domain?: string | null) {
  if (!domain) return null;
  const host = domain.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  return host || null;
}

const emailKey = (email?: string | null) => email?.trim().toLowerCase() || null;

// ---- Duplicate detection -------------------------------------------------------------------------------------

export type DuplicateMatch = { type: "organisation" | "contact" | "lead"; id: string; name: string; detail?: string | null; reason: string };

export async function findDuplicates(db: PrismaClient, input: {
  company?: string | null; domain?: string | null; email?: string | null; phone?: string | null; excludeId?: string;
}): Promise<DuplicateMatch[]> {
  const name = input.company ? companyKey(input.company) : null;
  const domain = domainKey(input.domain);
  const email = emailKey(input.email);
  const phone = phoneKey(input.phone);
  // An email at a company domain also suggests that organisation, unless it is a personal address.
  const emailDomain = email?.split("@")[1];
  const companyDomain = domain ?? (emailDomain && !/^(gmail|yahoo|hotmail|outlook|icloud|proton)\./.test(emailDomain) ? emailDomain : null);
  const notSelf = input.excludeId ? { id: { not: input.excludeId } } : {};
  const matches: DuplicateMatch[] = [];

  const orgFilters: Prisma.OrganisationWhereInput[] = [];
  if (name) orgFilters.push({ nameKey: name });
  if (companyDomain) orgFilters.push({ domain: companyDomain });
  if (phone) orgFilters.push({ phoneKey: phone });
  if (orgFilters.length) {
    const rows = await db.organisation.findMany({ where: { archivedAt: null, OR: orgFilters, ...notSelf }, take: 10 });
    for (const row of rows) {
      const reason = name && row.nameKey === name ? "Same name" : companyDomain && row.domain === companyDomain ? "Same domain" : "Same phone";
      matches.push({ type: "organisation", id: row.id, name: row.name, detail: row.domain, reason });
    }
  }

  const personFilters: { email?: string; phoneKey?: string }[] = [];
  if (email) personFilters.push({ email });
  if (phone) personFilters.push({ phoneKey: phone });
  if (personFilters.length) {
    const contacts = await db.contact.findMany({ where: { archivedAt: null, OR: personFilters, ...notSelf }, take: 10 });
    for (const row of contacts) {
      matches.push({ type: "contact", id: row.id, name: row.name, detail: row.email, reason: email && row.email === email ? "Same email" : "Same phone" });
    }
  }

  const leadFilters: Prisma.LeadWhereInput[] = [...personFilters];
  if (name) leadFilters.push({ companyKey: name });
  if (leadFilters.length) {
    const leads = await db.lead.findMany({ where: { archivedAt: null, status: { notIn: ["CONVERTED", "DISQUALIFIED"] }, OR: leadFilters, ...notSelf }, take: 10 });
    for (const row of leads) {
      const reason = email && row.email === email ? "Same email" : phone && row.phoneKey === phone ? "Same phone" : "Same company";
      matches.push({ type: "lead", id: row.id, name: row.name, detail: row.company, reason });
    }
  }
  return matches;
}

/** A contact is compared with people only: sharing a domain or phone with a company is normal when it works there. */
async function assertNoDuplicates(db: PrismaClient, allow: boolean | undefined, input: Parameters<typeof findDuplicates>[1], peopleOnly = false) {
  if (allow) return;
  const matches = (await findDuplicates(db, input)).filter((match) => !peopleOnly || match.type !== "organisation");
  if (matches.length > 0) throw new AppError("duplicate", 409, "This looks like a duplicate of an existing record", { matches });
}

/** Existing records that share a normalised key, for clean-up. Merging is not built; this only reports them. */
export async function listDuplicateGroups(db: PrismaClient) {
  const [names, emails, phones] = await Promise.all([
    db.organisation.groupBy({ by: ["nameKey"], where: { archivedAt: null }, having: { nameKey: { _count: { gt: 1 } } }, _count: { nameKey: true }, orderBy: { nameKey: "asc" }, take: 50 }),
    db.contact.groupBy({ by: ["email"], where: { archivedAt: null, email: { not: null } }, having: { email: { _count: { gt: 1 } } }, _count: { email: true }, orderBy: { email: "asc" }, take: 50 }),
    db.contact.groupBy({ by: ["phoneKey"], where: { archivedAt: null, phoneKey: { not: null } }, having: { phoneKey: { _count: { gt: 1 } } }, _count: { phoneKey: true }, orderBy: { phoneKey: "asc" }, take: 50 }),
  ]);
  const organisations = await db.organisation.findMany({
    where: { archivedAt: null, nameKey: { in: names.map((n) => n.nameKey) } }, select: { id: true, name: true, nameKey: true, domain: true }, orderBy: { name: "asc" },
  });
  const contacts = await db.contact.findMany({
    where: { archivedAt: null, OR: [{ email: { in: emails.map((e) => e.email!) } }, { phoneKey: { in: phones.map((p) => p.phoneKey!) } }] },
    select: { id: true, name: true, email: true, phone: true, phoneKey: true, organisation: { select: { id: true, name: true } } }, orderBy: { name: "asc" },
  });
  return {
    organisations: names.map((n) => ({ key: n.nameKey, records: organisations.filter((o) => o.nameKey === n.nameKey) })),
    contactsByEmail: emails.map((e) => ({ key: e.email!, records: contacts.filter((c) => c.email === e.email) })),
    contactsByPhone: phones.map((p) => ({ key: p.phoneKey!, records: contacts.filter((c) => c.phoneKey === p.phoneKey) })),
  };
}

// ---- Organisations -------------------------------------------------------------------------------------------

export type OrganisationInput = {
  name: string; domain?: string | null; phone?: string | null; industry?: string | null; address?: string | null; notes?: string | null; ownerId?: string | null;
};

function organisationData(input: Partial<OrganisationInput>) {
  return {
    ...input,
    ...(input.name !== undefined ? { nameKey: companyKey(input.name) } : {}),
    ...(input.domain !== undefined ? { domain: domainKey(input.domain) } : {}),
    ...(input.phone !== undefined ? { phoneKey: phoneKey(input.phone) } : {}),
  };
}

const page = (n?: number) => Math.max(1, n ?? 1);

export async function listOrganisations(db: PrismaClient, input: { q?: string; page?: number; clientsOnly?: boolean }) {
  const contains = input.q ? escapeLike(input.q) : undefined;
  const where: Prisma.OrganisationWhereInput = {
    archivedAt: null,
    ...(input.clientsOnly ? { isClient: true } : {}),
    ...(contains ? { OR: [{ name: { contains, mode: "insensitive" } }, { domain: { contains, mode: "insensitive" } }] } : {}),
  };
  const [items, total] = await Promise.all([
    db.organisation.findMany({
      where, orderBy: { name: "asc" }, take: PAGE_SIZE, skip: (page(input.page) - 1) * PAGE_SIZE,
      include: { owner: { select: { email: true, name: true } }, _count: { select: { contacts: { where: { archivedAt: null } }, opportunities: true } } },
    }),
    db.organisation.count({ where }),
  ]);
  return { items, total, page: page(input.page), pageSize: PAGE_SIZE };
}

export async function getOrganisation(db: PrismaClient, id: string) {
  const organisation = await db.organisation.findFirst({
    where: { id, archivedAt: null },
    include: {
      owner: { select: { email: true, name: true } },
      contacts: { where: { archivedAt: null }, orderBy: { name: "asc" } },
      opportunities: { orderBy: { createdAt: "desc" }, select: { id: true, title: true, stage: true, value: true, currency: true } },
      activities: { orderBy: { createdAt: "desc" }, take: 50, include: { createdBy: { select: { email: true, name: true } } } },
    },
  });
  if (!organisation) throw notFound("Organisation not found");
  return organisation;
}

export async function createOrganisation(db: PrismaClient, actor: AuthUser, input: OrganisationInput & { allowDuplicate?: boolean }) {
  const { allowDuplicate, ...fields } = input;
  await assertNoDuplicates(db, allowDuplicate, { company: fields.name, domain: fields.domain, phone: fields.phone });
  return db.$transaction(async (tx) => {
    const created = await tx.organisation.create({ data: { ...organisationData(fields), name: fields.name, nameKey: companyKey(fields.name) } });
    await audit(tx, { actorId: actor.id, action: "organisation.create", entity: "Organisation", entityId: created.id, meta: { duplicateOverride: !!allowDuplicate } });
    return created;
  });
}

export async function updateOrganisation(db: PrismaClient, actor: AuthUser, id: string, input: Partial<OrganisationInput> & { allowDuplicate?: boolean }) {
  const { allowDuplicate, ...fields } = input;
  const existing = await db.organisation.findFirst({ where: { id, archivedAt: null } });
  if (!existing) throw notFound("Organisation not found");
  await assertNoDuplicates(db, allowDuplicate, { company: fields.name, domain: fields.domain, phone: fields.phone, excludeId: id });
  return db.$transaction(async (tx) => {
    const updated = await tx.organisation.update({ where: { id }, data: organisationData(fields) });
    await audit(tx, { actorId: actor.id, action: "organisation.update", entity: "Organisation", entityId: id, meta: { fields: Object.keys(fields) } });
    return updated;
  });
}

export async function archiveOrganisation(db: PrismaClient, actor: AuthUser, id: string) {
  const open = await db.opportunity.count({ where: { organisationId: id, stage: { notIn: ["WON", "LOST"] } } });
  if (open > 0) throw conflict("Close this organisation's open opportunities before archiving it");
  await db.$transaction(async (tx) => {
    const archived = await tx.organisation.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } });
    if (archived.count !== 1) throw notFound("Organisation not found");
    await audit(tx, { actorId: actor.id, action: "organisation.archive", entity: "Organisation", entityId: id });
  });
}

// ---- Contacts ------------------------------------------------------------------------------------------------

export type ContactInput = { organisationId: string; name: string; jobTitle?: string | null; email?: string | null; phone?: string | null };

function contactData(input: Partial<ContactInput>) {
  return {
    ...input,
    ...(input.email !== undefined ? { email: emailKey(input.email) } : {}),
    ...(input.phone !== undefined ? { phoneKey: phoneKey(input.phone) } : {}),
  };
}

async function assertOrganisationLive(db: Pick<PrismaClient, "organisation">, id: string) {
  if (!await db.organisation.findFirst({ where: { id, archivedAt: null }, select: { id: true } })) throw badRequest("That organisation does not exist or is archived");
}

export async function listContacts(db: PrismaClient, input: { q?: string; page?: number; organisationId?: string }) {
  const contains = input.q ? escapeLike(input.q) : undefined;
  const where: Prisma.ContactWhereInput = {
    archivedAt: null,
    ...(input.organisationId ? { organisationId: input.organisationId } : {}),
    ...(contains ? { OR: [{ name: { contains, mode: "insensitive" } }, { email: { contains, mode: "insensitive" } }, { phone: { contains } }] } : {}),
  };
  const [items, total] = await Promise.all([
    db.contact.findMany({ where, orderBy: { name: "asc" }, take: PAGE_SIZE, skip: (page(input.page) - 1) * PAGE_SIZE, include: { organisation: { select: { id: true, name: true } } } }),
    db.contact.count({ where }),
  ]);
  return { items, total, page: page(input.page), pageSize: PAGE_SIZE };
}

export async function createContact(db: PrismaClient, actor: AuthUser, input: ContactInput & { allowDuplicate?: boolean }) {
  const { allowDuplicate, ...fields } = input;
  await assertOrganisationLive(db, fields.organisationId);
  await assertNoDuplicates(db, allowDuplicate, { email: fields.email, phone: fields.phone }, true);
  return db.$transaction(async (tx) => {
    const created = await tx.contact.create({ data: { ...contactData(fields), name: fields.name, organisationId: fields.organisationId } });
    await audit(tx, { actorId: actor.id, action: "contact.create", entity: "Contact", entityId: created.id, meta: { duplicateOverride: !!allowDuplicate } });
    return created;
  });
}

export async function updateContact(db: PrismaClient, actor: AuthUser, id: string, input: Partial<ContactInput> & { allowDuplicate?: boolean }) {
  const { allowDuplicate, ...fields } = input;
  if (!await db.contact.findFirst({ where: { id, archivedAt: null }, select: { id: true } })) throw notFound("Contact not found");
  if (fields.organisationId) await assertOrganisationLive(db, fields.organisationId);
  await assertNoDuplicates(db, allowDuplicate, { email: fields.email, phone: fields.phone, excludeId: id }, true);
  return db.$transaction(async (tx) => {
    const updated = await tx.contact.update({ where: { id }, data: contactData(fields) });
    await audit(tx, { actorId: actor.id, action: "contact.update", entity: "Contact", entityId: id, meta: { fields: Object.keys(fields) } });
    return updated;
  });
}

export async function archiveContact(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const archived = await tx.contact.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } });
    if (archived.count !== 1) throw notFound("Contact not found");
    await audit(tx, { actorId: actor.id, action: "contact.archive", entity: "Contact", entityId: id });
  });
}

// ---- Leads ---------------------------------------------------------------------------------------------------

export type LeadInput = {
  name: string; company?: string | null; email?: string | null; phone?: string | null; source?: string | null; notes?: string | null; ownerId?: string | null; campaignId?: string | null;
};

function leadData(input: Partial<LeadInput>) {
  return {
    ...input,
    ...(input.company !== undefined ? { companyKey: input.company ? companyKey(input.company) : null } : {}),
    ...(input.email !== undefined ? { email: emailKey(input.email) } : {}),
    ...(input.phone !== undefined ? { phoneKey: phoneKey(input.phone) } : {}),
  };
}

export async function listLeads(db: PrismaClient, input: { q?: string; page?: number; status?: LeadStatus }) {
  const contains = input.q ? escapeLike(input.q) : undefined;
  const where: Prisma.LeadWhereInput = {
    archivedAt: null,
    ...(input.status ? { status: input.status } : {}),
    ...(contains ? { OR: [{ name: { contains, mode: "insensitive" } }, { company: { contains, mode: "insensitive" } }, { email: { contains, mode: "insensitive" } }] } : {}),
  };
  const [items, total] = await Promise.all([
    db.lead.findMany({ where, orderBy: { createdAt: "desc" }, take: PAGE_SIZE, skip: (page(input.page) - 1) * PAGE_SIZE, include: { owner: { select: { email: true, name: true } } } }),
    db.lead.count({ where }),
  ]);
  return { items, total, page: page(input.page), pageSize: PAGE_SIZE };
}

export async function createLead(db: PrismaClient, actor: AuthUser, input: LeadInput & { allowDuplicate?: boolean }) {
  const { allowDuplicate, ...fields } = input;
  await assertNoDuplicates(db, allowDuplicate, { company: fields.company, email: fields.email, phone: fields.phone });
  return db.$transaction(async (tx) => {
    const created = await tx.lead.create({ data: { ...leadData(fields), name: fields.name, ownerId: fields.ownerId ?? actor.id } });
    await audit(tx, { actorId: actor.id, action: "lead.create", entity: "Lead", entityId: created.id, meta: { duplicateOverride: !!allowDuplicate } });
    await emitWorkflow(tx, { type: "new_lead", key: `new_lead:${created.id}`, payload: { leadId: created.id } });
    return created;
  });
}

export async function updateLead(db: PrismaClient, actor: AuthUser, id: string, input: Partial<LeadInput> & { status?: Exclude<LeadStatus, "CONVERTED">; allowDuplicate?: boolean }) {
  const { allowDuplicate, ...fields } = input;
  const existing = await db.lead.findFirst({ where: { id, archivedAt: null } });
  if (!existing) throw notFound("Lead not found");
  if (existing.status === "CONVERTED") throw conflict("A converted lead cannot be changed. Edit the organisation or contact instead");
  await assertNoDuplicates(db, allowDuplicate, { company: fields.company, email: fields.email, phone: fields.phone, excludeId: id });
  return db.$transaction(async (tx) => {
    const updated = await tx.lead.update({ where: { id }, data: leadData(fields) });
    await audit(tx, { actorId: actor.id, action: "lead.update", entity: "Lead", entityId: id, meta: { fields: Object.keys(fields) } });
    return updated;
  });
}

/** Turns a qualified lead into an organisation, a contact and an open opportunity, all or nothing. */
export async function convertLead(db: PrismaClient, actor: AuthUser, id: string, input: {
  organisationId?: string | null; organisationName?: string | null; title: string; value: string; currency?: string; allowDuplicate?: boolean;
}) {
  const lead = await db.lead.findFirst({ where: { id, archivedAt: null } });
  if (!lead) throw notFound("Lead not found");
  if (lead.status === "CONVERTED") throw conflict("This lead has already been converted");
  if (lead.status === "DISQUALIFIED") throw conflict("A disqualified lead cannot be converted");

  const organisationName = input.organisationName?.trim() || lead.company?.trim();
  if (input.organisationId) await assertOrganisationLive(db, input.organisationId);
  else if (!organisationName) throw badRequest("Choose an organisation or give a company name");
  else if (!input.allowDuplicate) {
    const matches = (await findDuplicates(db, { company: organisationName })).filter((m) => m.type === "organisation");
    if (matches.length > 0) throw new AppError("duplicate", 409, "An organisation with this name already exists. Choose it, or confirm you want a new one", { matches });
  }

  return db.$transaction(async (tx) => {
    const claimed = await tx.lead.updateMany({ where: { id, status: { notIn: ["CONVERTED", "DISQUALIFIED"] } }, data: { status: "CONVERTED" } });
    if (claimed.count !== 1) throw conflict("This lead has already been converted");
    const organisationId = input.organisationId
      ?? (await tx.organisation.create({ data: { name: organisationName!, nameKey: companyKey(organisationName!), ownerId: lead.ownerId ?? actor.id } })).id;
    const contact = await tx.contact.create({ data: { organisationId, name: lead.name, email: lead.email, phone: lead.phone, phoneKey: lead.phoneKey } });
    const opportunity = await tx.opportunity.create({
      data: { organisationId, contactId: contact.id, title: input.title, value: input.value, currency: input.currency ?? DEFAULT_CURRENCY, stage: "QUALIFIED", probability: 25, ownerId: lead.ownerId ?? actor.id },
    });
    await tx.lead.update({ where: { id }, data: { convertedOrganisationId: organisationId, convertedContactId: contact.id, convertedOpportunityId: opportunity.id } });
    await tx.activity.updateMany({ where: { leadId: id }, data: { organisationId, contactId: contact.id, opportunityId: opportunity.id } });
    await audit(tx, { actorId: actor.id, action: "lead.convert", entity: "Lead", entityId: id, meta: { organisationId, contactId: contact.id, opportunityId: opportunity.id } });
    return { organisationId, contactId: contact.id, opportunityId: opportunity.id };
  });
}

// ---- Activities ----------------------------------------------------------------------------------------------

export type ActivityInput = {
  type: ActivityType; subject: string; body?: string | null; dueAt?: Date | null;
  organisationId?: string | null; contactId?: string | null; leadId?: string | null; opportunityId?: string | null;
};

export async function listActivities(db: PrismaClient, input: { open?: boolean; page?: number; organisationId?: string; leadId?: string; opportunityId?: string }) {
  const where: Prisma.ActivityWhereInput = {
    ...(input.open ? { completedAt: null, dueAt: { not: null } } : {}),
    ...(input.organisationId ? { organisationId: input.organisationId } : {}),
    ...(input.leadId ? { leadId: input.leadId } : {}),
    ...(input.opportunityId ? { opportunityId: input.opportunityId } : {}),
  };
  const [items, total] = await Promise.all([
    db.activity.findMany({
      where, orderBy: input.open ? { dueAt: "asc" } : { createdAt: "desc" }, take: PAGE_SIZE, skip: (page(input.page) - 1) * PAGE_SIZE,
      include: {
        createdBy: { select: { email: true, name: true } }, organisation: { select: { id: true, name: true } }, contact: { select: { id: true, name: true } },
        lead: { select: { id: true, name: true } }, opportunity: { select: { id: true, title: true } },
      },
    }),
    db.activity.count({ where }),
  ]);
  return { items, total, page: page(input.page), pageSize: PAGE_SIZE };
}

export async function createActivity(db: PrismaClient, actor: AuthUser, input: ActivityInput) {
  if (!input.organisationId && !input.contactId && !input.leadId && !input.opportunityId) {
    throw badRequest("Link the activity to an organisation, contact, lead or opportunity");
  }
  return db.$transaction(async (tx) => {
    const created = await tx.activity.create({ data: { ...input, createdById: actor.id } });
    await audit(tx, { actorId: actor.id, action: "activity.create", entity: "Activity", entityId: created.id, meta: { type: input.type } });
    return created;
  });
}

export async function setActivityCompleted(db: PrismaClient, actor: AuthUser, id: string, completed: boolean) {
  await db.$transaction(async (tx) => {
    const updated = await tx.activity.updateMany({ where: { id }, data: { completedAt: completed ? new Date() : null } });
    if (updated.count !== 1) throw notFound("Activity not found");
    await audit(tx, { actorId: actor.id, action: completed ? "activity.complete" : "activity.reopen", entity: "Activity", entityId: id });
  });
}

export async function organisationOptions(db: PrismaClient) {
  return db.organisation.findMany({ where: { archivedAt: null }, orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true } });
}

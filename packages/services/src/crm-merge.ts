import type { PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest, forbidden, notFound } from "./errors";
import { hasPermission, type AuthUser } from "./rbac";

/**
 * Merges a duplicate into the record being kept. Everything linked to the duplicate moves across, empty fields on the
 * kept record are filled from the duplicate, and the duplicate is archived (never deleted) with a note saying where it
 * went. Posted journals are untouched: they do not reference organisations, so the ledger cannot change.
 */

const mergedNote = (existing: string | null, name: string, id: string) => [existing, `Merged into ${name} (${id}) on ${new Date().toISOString().slice(0, 10)}.`].filter(Boolean).join("\n");

export async function mergeOrganisations(db: PrismaClient, actor: AuthUser, input: { keepId: string; mergeId: string }) {
  if (!hasPermission(actor, "crm.write")) throw forbidden();
  if (input.keepId === input.mergeId) throw badRequest("Choose two different organisations");
  const [keep, merge] = await Promise.all([
    db.organisation.findUnique({ where: { id: input.keepId } }),
    db.organisation.findUnique({ where: { id: input.mergeId }, include: { _count: { select: { invoices: true } } } }),
  ]);
  if (!keep || keep.archivedAt) throw notFound("The organisation to keep was not found");
  if (!merge || merge.archivedAt) throw notFound("The duplicate was not found, or is already archived");
  // Moving invoices changes finance records, so it also needs Finance permission.
  if (merge._count.invoices > 0 && !hasPermission(actor, "finance.write")) throw forbidden("The duplicate has invoices, so merging it needs Finance permission too");

  return db.$transaction(async (tx) => {
    const where = { organisationId: merge.id };
    const moved = {
      contacts: (await tx.contact.updateMany({ where, data: { organisationId: keep.id } })).count,
      activities: (await tx.activity.updateMany({ where, data: { organisationId: keep.id } })).count,
      opportunities: (await tx.opportunity.updateMany({ where, data: { organisationId: keep.id } })).count,
      projects: (await tx.project.updateMany({ where, data: { organisationId: keep.id } })).count,
      invoices: (await tx.invoice.updateMany({ where, data: { organisationId: keep.id } })).count,
      leads: (await tx.lead.updateMany({ where: { convertedOrganisationId: merge.id }, data: { convertedOrganisationId: keep.id } })).count,
    };
    const clientSince = [keep.clientSince, merge.clientSince].filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    await tx.organisation.update({
      where: { id: keep.id },
      data: {
        domain: keep.domain ?? merge.domain, phone: keep.phone ?? merge.phone, phoneKey: keep.phoneKey ?? merge.phoneKey,
        industry: keep.industry ?? merge.industry, address: keep.address ?? merge.address, ownerId: keep.ownerId ?? merge.ownerId,
        notes: [keep.notes, merge.notes && merge.notes !== keep.notes ? `From ${merge.name}: ${merge.notes}` : null].filter(Boolean).join("\n\n") || null,
        isClient: keep.isClient || merge.isClient, clientSince,
      },
    });
    await tx.organisation.update({ where: { id: merge.id }, data: { archivedAt: new Date(), notes: mergedNote(merge.notes, keep.name, keep.id) } });
    await audit(tx, { actorId: actor.id, action: "organisation.merge", entity: "Organisation", entityId: keep.id, meta: { mergedId: merge.id, mergedName: merge.name, moved } });
    return { keptId: keep.id, moved };
  });
}

export async function mergeContacts(db: PrismaClient, actor: AuthUser, input: { keepId: string; mergeId: string }) {
  if (!hasPermission(actor, "crm.write")) throw forbidden();
  if (input.keepId === input.mergeId) throw badRequest("Choose two different contacts");
  const [keep, merge] = await Promise.all([db.contact.findUnique({ where: { id: input.keepId } }), db.contact.findUnique({ where: { id: input.mergeId } })]);
  if (!keep || keep.archivedAt) throw notFound("The contact to keep was not found");
  if (!merge || merge.archivedAt) throw notFound("The duplicate was not found, or is already archived");

  return db.$transaction(async (tx) => {
    const where = { contactId: merge.id };
    const moved = {
      activities: (await tx.activity.updateMany({ where, data: { contactId: keep.id } })).count,
      opportunities: (await tx.opportunity.updateMany({ where, data: { contactId: keep.id } })).count,
      leads: (await tx.lead.updateMany({ where: { convertedContactId: merge.id }, data: { convertedContactId: keep.id } })).count,
    };
    await tx.contact.update({
      where: { id: keep.id },
      data: { email: keep.email ?? merge.email, phone: keep.phone ?? merge.phone, phoneKey: keep.phoneKey ?? merge.phoneKey, jobTitle: keep.jobTitle ?? merge.jobTitle },
    });
    await tx.contact.update({ where: { id: merge.id }, data: { archivedAt: new Date() } });
    await audit(tx, { actorId: actor.id, action: "contact.merge", entity: "Contact", entityId: keep.id, meta: { mergedId: merge.id, mergedName: merge.name, moved } });
    return { keptId: keep.id, moved };
  });
}

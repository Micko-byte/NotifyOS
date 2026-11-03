import { Prisma, type PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { formatMoney } from "./money";
import { notify } from "./notifications";
import { hasPermission, type AuthUser } from "./rbac";

// Moves to company settings in Phase 4.
const PAYMENT_TERMS_DAYS = 30;

type Handler = {
  /** Needed on top of approvals.decide, so a person can only approve what their role covers. */
  permission: string;
  href: (entityId: string) => string;
  apply: (tx: Prisma.TransactionClient, entityId: string, approved: boolean) => Promise<void>;
};

const HANDLERS: Record<string, Handler> = {
  "invoice.issue": {
    permission: "finance.approve",
    href: () => "/approvals",
    async apply(tx, entityId, approved) {
      const now = new Date();
      const data = approved
        ? { status: "ISSUED" as const, issuedAt: now, dueAt: new Date(now.getTime() + PAYMENT_TERMS_DAYS * 86400000) }
        : { status: "DRAFT" as const };
      // Posting the receivable journal joins this step in Phase 4.
      const updated = await tx.invoice.updateMany({ where: { id: entityId, status: "PENDING_APPROVAL" }, data });
      if (updated.count !== 1) throw conflict("This invoice is no longer waiting for approval");
    },
  },
};

async function usersWhoCanDecide(tx: Prisma.TransactionClient) {
  const users = await tx.user.findMany({
    where: { status: "ACTIVE", roles: { some: { role: { permissions: { some: { permission: { key: { in: ["*", "approvals.decide"] } } } } } } } },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

export async function requestApproval(tx: Prisma.TransactionClient, input: {
  action: string; entityType: string; entityId: string; summary: string; payload: Prisma.InputJsonValue; requestedBy: string;
}) {
  if (!HANDLERS[input.action]) throw new Error(`No approval handler for ${input.action}`);
  try {
    const request = await tx.approvalRequest.create({ data: input });
    for (const userId of await usersWhoCanDecide(tx)) {
      if (userId !== input.requestedBy) await notify(tx, { userId, title: "Approval needed", body: input.summary, href: "/approvals" });
    }
    return request;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict("This is already waiting for approval");
    throw error;
  }
}

export async function decideApproval(db: PrismaClient, actor: AuthUser, id: string, input: { approved: boolean; note?: string | null }) {
  const request = await db.approvalRequest.findUnique({ where: { id } });
  if (!request) throw notFound("Approval request not found");
  const handler = HANDLERS[request.action];
  if (!handler || !hasPermission(actor, handler.permission)) throw forbidden("Your role cannot decide this request");
  // Four-eyes control: applies to Super Admins too.
  if (request.requestedBy === actor.id) throw forbidden("Someone other than the person who requested this must decide it");
  if (!input.approved && !input.note?.trim()) throw badRequest("Give a reason when rejecting");

  await db.$transaction(async (tx) => {
    const claimed = await tx.approvalRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: input.approved ? "APPROVED" : "REJECTED", decidedBy: actor.id, decidedAt: new Date(), decisionNote: input.note?.trim() || null },
    });
    if (claimed.count !== 1) throw conflict("This request has already been decided");
    await handler.apply(tx, request.entityId, input.approved);
    await audit(tx, { actorId: actor.id, action: `approval.${input.approved ? "approve" : "reject"}`, entity: request.entityType, entityId: request.entityId, meta: { approvalId: id, action: request.action } });
    await notify(tx, {
      userId: request.requestedBy,
      title: input.approved ? "Request approved" : "Request rejected",
      body: `${request.summary}${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      href: handler.href(request.entityId),
    });
  });
}

export async function listApprovals(db: PrismaClient, status?: "PENDING" | "APPROVED" | "REJECTED") {
  return db.approvalRequest.findMany({
    where: { status }, orderBy: { createdAt: "desc" }, take: 100,
    select: {
      id: true, action: true, entityType: true, entityId: true, summary: true, payload: true, status: true, decisionNote: true, decidedAt: true, createdAt: true,
      requestedBy: true, requester: { select: { email: true, name: true } }, decider: { select: { email: true, name: true } },
    },
  });
}

/** Sends a rejected invoice back for approval. */
export async function resubmitInvoice(db: PrismaClient, actor: AuthUser, invoiceId: string) {
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId }, include: { organisation: { select: { name: true } } } });
  if (!invoice) throw notFound("Invoice not found");
  await db.$transaction(async (tx) => {
    const moved = await tx.invoice.updateMany({ where: { id: invoiceId, status: "DRAFT" }, data: { status: "PENDING_APPROVAL" } });
    if (moved.count !== 1) throw conflict("Only a draft invoice can be submitted for approval");
    await requestApproval(tx, {
      action: "invoice.issue", entityType: "Invoice", entityId: invoiceId, requestedBy: actor.id,
      summary: `Issue invoice ${invoice.number} to ${invoice.organisation.name} for ${formatMoney(invoice.total.toFixed(2), invoice.currency)}.`,
      payload: { number: invoice.number, total: invoice.total.toFixed(2), currency: invoice.currency, organisation: invoice.organisation.name },
    });
    await audit(tx, { actorId: actor.id, action: "invoice.submit", entity: "Invoice", entityId: invoiceId });
  });
}

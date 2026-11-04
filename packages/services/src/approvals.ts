import { Prisma, type PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { postInvoiceIssue } from "./ledger";
import { notify } from "./notifications";
import { hasPermission, type AuthUser } from "./rbac";

const DEFAULT_PAYMENT_TERMS_DAYS = 30;

type Handler = {
  /** Needed on top of approvals.decide, so a person can only approve what their role covers. */
  permission: string | ((request: { payload: Prisma.JsonValue }) => string);
  href: (entityId: string) => string;
  apply: (tx: Prisma.TransactionClient, entityId: string, approved: boolean, actorId: string) => Promise<void>;
  /** For work that opens its own transactions. Runs once the decision has committed, and reports failure to the decider. */
  afterCommit?: (db: PrismaClient, entityId: string) => Promise<{ ok: boolean; error?: string }>;
};

const HANDLERS: Record<string, Handler> = {
  "invoice.issue": {
    permission: "finance.approve",
    href: () => "/approvals",
    async apply(tx, entityId, approved, actorId) {
      const now = new Date();
      const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: entityId }, select: { dueAt: true } });
      const setting = await tx.companySetting.findUnique({ where: { key: "paymentTermsDays" } });
      const termsDays = setting ? Number.parseInt(setting.value, 10) : DEFAULT_PAYMENT_TERMS_DAYS;
      const data = approved
        ? { status: "ISSUED" as const, issuedAt: now, dueAt: invoice.dueAt ?? new Date(now.getTime() + termsDays * 86400000) }
        : { status: "DRAFT" as const };
      const updated = await tx.invoice.updateMany({ where: { id: entityId, status: "PENDING_APPROVAL" }, data });
      if (updated.count !== 1) throw conflict("This invoice is no longer waiting for approval");
      // In the same transaction: an invoice is only issued if its journal posts.
      if (approved) await postInvoiceIssue(tx, entityId, { date: now, actorId });
    },
  },
  // A level 3 agent action. The decider needs the same permission the action needs, and it runs as the person who asked.
  "agent.action": {
    permission: (request) => (request.payload as { permission: string }).permission,
    href: () => "/ai/runs",
    async apply(tx, entityId, approved) {
      if (!approved) await tx.agentToolCall.updateMany({ where: { id: entityId, status: "AWAITING_APPROVAL" }, data: { status: "REJECTED", finishedAt: new Date() } });
    },
    async afterCommit(db, entityId) {
      // Imported here because the agent tools themselves use the services that request approvals.
      const { executeApprovedCall } = await import("./agent-runner");
      return executeApprovedCall(db, entityId);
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
  const required = handler && (typeof handler.permission === "function" ? handler.permission(request) : handler.permission);
  if (!handler || !required || !hasPermission(actor, required)) throw forbidden("Your role cannot decide this request");
  // Four-eyes control: applies to Super Admins too.
  if (request.requestedBy === actor.id) throw forbidden("Someone other than the person who requested this must decide it");
  if (!input.approved && !input.note?.trim()) throw badRequest("Give a reason when rejecting");

  await db.$transaction(async (tx) => {
    const claimed = await tx.approvalRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: input.approved ? "APPROVED" : "REJECTED", decidedBy: actor.id, decidedAt: new Date(), decisionNote: input.note?.trim() || null },
    });
    if (claimed.count !== 1) throw conflict("This request has already been decided");
    await handler.apply(tx, request.entityId, input.approved, actor.id);
    await audit(tx, { actorId: actor.id, action: `approval.${input.approved ? "approve" : "reject"}`, entity: request.entityType, entityId: request.entityId, meta: { approvalId: id, action: request.action } });
    await notify(tx, {
      userId: request.requestedBy,
      title: input.approved ? "Request approved" : "Request rejected",
      body: `${request.summary}${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      href: handler.href(request.entityId),
    });
  });
  if (input.approved && handler.afterCommit) {
    const outcome = await handler.afterCommit(db, request.entityId);
    if (!outcome.ok) return { executionError: outcome.error ?? "It could not be carried out" };
  }
  return { executionError: null };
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


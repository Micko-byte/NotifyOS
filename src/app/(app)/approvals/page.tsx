import { listApprovals } from "@services/approvals";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { ApprovalList } from "./approval-list";

export default async function ApprovalsPage() {
  const user = await requireUser("approvals.decide");
  const items = toClient(await listApprovals(db));
  const rejectedInvoices = await db.invoice.findMany({ where: { status: "DRAFT" }, select: { id: true } });
  return (
    <section>
      <PageHeader title="Approvals" description="Someone other than the requester must decide each request. This applies to Super Admins too." />
      <ApprovalList
        items={items.map((item) => ({ ...item, requesterName: item.requester.name ?? item.requester.email, deciderName: item.decider ? item.decider.name ?? item.decider.email : null }))}
        currentUserId={user.id}
        canResubmit={hasPermission(user, "finance.write")}
        draftInvoiceIds={rejectedInvoices.map((invoice) => invoice.id)}
      />
    </section>
  );
}

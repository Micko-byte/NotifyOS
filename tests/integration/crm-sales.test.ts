import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { decideApproval, listApprovals } from "../../packages/services/src/approvals";
import { submitInvoice } from "../../packages/services/src/finance";
import {
  archiveOrganisation, convertLead, createActivity, createContact, createLead, createOrganisation, findDuplicates, listDuplicateGroups, listOrganisations, updateLead, updateOrganisation,
} from "../../packages/services/src/crm";
import { AppError } from "../../packages/services/src/errors";
import { loadSessionUser } from "../../packages/services/src/identity";
import { listNotifications } from "../../packages/services/src/notifications";
import {
  createOpportunity, createProposal, createQuotation, createTarget, deleteDraftQuotation, getOpportunity, moveOpportunity, salesForecast, setQuotationStatus, updateOpportunity, updateProposal,
} from "../../packages/services/src/sales";
import { globalSearch } from "../../packages/services/src/search";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}

async function setup() {
  const seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
  const finance = await actorFor("finance@example.test", ["FINANCE"]);
  const organisation = await createOrganisation(prisma, seller, { name: "Acme Kenya Ltd", domain: "acme.co.ke" });
  const deal = await createOpportunity(prisma, seller, { organisationId: organisation.id, title: "Website", value: "1000.00" });
  return { seller, finance, organisation, deal };
}

const code = (error: unknown) => (error instanceof AppError ? error.code : String(error));

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe("duplicate detection", () => {
  it("blocks a likely duplicate organisation until the person confirms", async () => {
    const { seller } = await setup();
    const attempt = createOrganisation(prisma, seller, { name: "ACME Kenya Limited" });
    await expect(attempt).rejects.toSatisfy((e) => code(e) === "duplicate");
    expect(await prisma.organisation.count()).toBe(1);

    await createOrganisation(prisma, seller, { name: "ACME Kenya Limited", allowDuplicate: true });
    expect(await prisma.organisation.count()).toBe(2);
    const override = await prisma.auditLog.findFirstOrThrow({ where: { action: "organisation.create" }, orderBy: { createdAt: "desc" } });
    expect(override.meta).toEqual({ duplicateOverride: true });
    expect((await listDuplicateGroups(prisma)).organisations[0].records).toHaveLength(2);
  });

  it("matches on domain, on email and on phone written differently", async () => {
    const { seller, organisation } = await setup();
    await expect(createOrganisation(prisma, seller, { name: "Different Name", domain: "https://www.acme.co.ke/" })).rejects.toSatisfy((e) => code(e) === "duplicate");
    await createContact(prisma, seller, { organisationId: organisation.id, name: "Jane", email: "Jane@Acme.co.ke", phone: "0712 345 678" });
    await expect(createContact(prisma, seller, { organisationId: organisation.id, name: "J", email: "jane@acme.co.ke" })).rejects.toSatisfy((e) => code(e) === "duplicate");
    await expect(createLead(prisma, seller, { name: "J", phone: "+254712345678" })).rejects.toSatisfy((e) => code(e) === "duplicate");
    const matches = await findDuplicates(prisma, { email: "someone@acme.co.ke" });
    expect(matches.map((m) => m.name)).toEqual(["Acme Kenya Ltd"]);
  });

  it("does not flag free email domains, or a record against itself", async () => {
    const { seller, organisation } = await setup();
    await updateOrganisation(prisma, seller, organisation.id, { domain: "gmail.com" });
    expect(await findDuplicates(prisma, { email: "stranger@gmail.com" })).toEqual([]);
    await expect(updateOrganisation(prisma, seller, organisation.id, { name: "Acme Kenya Limited" })).resolves.toBeTruthy();
  });

  it("ignores archived records", async () => {
    const seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
    const organisation = await createOrganisation(prisma, seller, { name: "Old Co" });
    await archiveOrganisation(prisma, seller, organisation.id);
    await expect(createOrganisation(prisma, seller, { name: "Old Co" })).resolves.toBeTruthy();
    expect((await listOrganisations(prisma, {})).total).toBe(1);
  });
});

describe("leads", () => {
  it("converts into an organisation, contact and open deal, carrying activity across", async () => {
    const seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
    const lead = await createLead(prisma, seller, { name: "Jane", company: "New Co", email: "jane@new.co.ke" });
    await createActivity(prisma, seller, { type: "CALL", subject: "Intro", leadId: lead.id });

    const result = await convertLead(prisma, seller, lead.id, { title: "New Co deal", value: "500", currency: "USD" });
    const deal = await getOpportunity(prisma, result.opportunityId);
    expect(deal.stage).toBe("QUALIFIED");
    expect(deal.currency).toBe("USD");
    expect(deal.contact?.email).toBe("jane@new.co.ke");
    expect(deal.activities.map((a) => a.subject)).toEqual(["Intro"]);

    await expect(convertLead(prisma, seller, lead.id, { title: "Again", value: "1" })).rejects.toThrow(/already been converted/);
    await expect(updateLead(prisma, seller, lead.id, { notes: "x" })).rejects.toThrow(/cannot be changed/);
  });

  it("asks before creating an organisation that already exists, and rolls back fully on failure", async () => {
    const { seller, organisation } = await setup();
    const lead = await createLead(prisma, seller, { name: "Bob", company: "Acme Kenya", allowDuplicate: true });
    await expect(convertLead(prisma, seller, lead.id, { title: "D", value: "1" })).rejects.toSatisfy((e) => code(e) === "duplicate");
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe("NEW");

    // An unknown currency fails the foreign key partway through. Nothing may be left behind.
    const contacts = await prisma.contact.count();
    await expect(convertLead(prisma, seller, lead.id, { organisationId: organisation.id, title: "D", value: "1", currency: "XXX" })).rejects.toThrow();
    expect(await prisma.contact.count()).toBe(contacts);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe("NEW");
  });

  it("refuses to convert a disqualified lead", async () => {
    const seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
    const lead = await createLead(prisma, seller, { name: "Jane", company: "New Co" });
    await updateLead(prisma, seller, lead.id, { status: "DISQUALIFIED" });
    await expect(convertLead(prisma, seller, lead.id, { title: "D", value: "1" })).rejects.toThrow(/disqualified/);
  });
});

describe("winning a deal", () => {
  it("activates the client, creates the project and an invoice waiting for approval", async () => {
    const { seller, finance, organisation, deal } = await setup();
    await moveOpportunity(prisma, seller, deal.id, { stage: "WON" });

    const won = await getOpportunity(prisma, deal.id);
    expect(won.stage).toBe("WON");
    expect(won.probability).toBe(100);
    expect(won.organisation.isClient).toBe(true);
    expect(won.project?.name).toBe("Website");
    expect(won.invoice?.status).toBe("PENDING_APPROVAL");
    expect(won.invoice?.number).toMatch(/^INV-\d{4}-00001$/);
    // 1000.00 plus the configured 16% VAT.
    expect(won.invoice?.total.toFixed(2)).toBe("1160.00");
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: organisation.id } })).clientSince).not.toBeNull();

    const items = await prisma.invoiceItem.findMany({ where: { invoiceId: won.invoice!.id } });
    expect(items[0].description).toBe("Website");
    expect(items[0].taxRate.toFixed(4)).toBe("0.1600");

    const [approval] = await listApprovals(prisma, "PENDING");
    expect(approval.entityId).toBe(won.invoice!.id);
    expect(approval.requestedBy).toBe(seller.id);
    expect((await listNotifications(prisma, finance.id)).items[0].title).toBe("Approval needed");
    expect((await listNotifications(prisma, seller.id)).unread).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "opportunity.won", entityId: deal.id, actorId: seller.id } })).toBe(1);
  });

  it("is all or nothing: without a tax rate nothing changes and no invoice number is used", async () => {
    const { seller, organisation, deal } = await setup();
    await prisma.taxRate.updateMany({ data: { isDefault: false } });
    await expect(moveOpportunity(prisma, seller, deal.id, { stage: "WON" })).rejects.toThrow(/No default tax rate/);
    expect((await prisma.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).stage).toBe("NEW");
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: organisation.id } })).isClient).toBe(false);
    expect(await prisma.project.count()).toBe(0);
    expect(await prisma.invoice.count()).toBe(0);
    expect(await prisma.documentCounter.count()).toBe(0);
  });

  it("rolls everything back when a late step fails, and gives the invoice number back", async () => {
    const { seller, organisation, deal } = await setup();
    // A project already linked to this deal makes the win fail after the deal and client have been updated.
    await prisma.project.create({ data: { name: "Clash", organisationId: organisation.id, opportunityId: deal.id } });
    await expect(moveOpportunity(prisma, seller, deal.id, { stage: "WON" })).rejects.toThrow();
    expect((await prisma.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).stage).toBe("NEW");
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: organisation.id } })).isClient).toBe(false);
    expect(await prisma.invoice.count()).toBe(0);
    await prisma.project.deleteMany();
    await moveOpportunity(prisma, seller, deal.id, { stage: "WON" });
    expect((await prisma.invoice.findFirstOrThrow()).number).toMatch(/-00001$/);
  });

  it("creates exactly one project and invoice when two people win at the same moment", async () => {
    const { seller, finance, deal } = await setup();
    const results = await Promise.allSettled([
      moveOpportunity(prisma, seller, deal.id, { stage: "WON" }),
      moveOpportunity(prisma, finance, deal.id, { stage: "WON" }),
      moveOpportunity(prisma, seller, deal.id, { stage: "WON" }),
    ]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(await prisma.project.count()).toBe(1);
    expect(await prisma.invoice.count()).toBe(1);
    expect(await prisma.approvalRequest.count()).toBe(1);
    expect((await prisma.organisation.findFirstOrThrow()).isClient).toBe(true);
  });

  it("gives every concurrent win its own gap-free invoice number", async () => {
    const seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
    const organisation = await createOrganisation(prisma, seller, { name: "Acme" });
    const deals = await Promise.all(Array.from({ length: 5 }, (_, i) => createOpportunity(prisma, seller, { organisationId: organisation.id, title: `D${i}`, value: "10" })));
    await Promise.all(deals.map((deal) => moveOpportunity(prisma, seller, deal.id, { stage: "WON" })));
    const numbers = (await prisma.invoice.findMany()).map((i) => i.number.slice(-5)).sort();
    expect(numbers).toEqual(["00001", "00002", "00003", "00004", "00005"]);
  });

  it("uses the accepted quotation's lines, tax and currency for the invoice", async () => {
    const { seller, deal } = await setup();
    const rejected = await createQuotation(prisma, seller, { opportunityId: deal.id, items: [{ description: "Old", quantity: "1", unitPrice: "5", taxCode: "VAT16" }] });
    await setQuotationStatus(prisma, seller, rejected.id, "SENT");
    await setQuotationStatus(prisma, seller, rejected.id, "REJECTED");
    const quotation = await createQuotation(prisma, seller, {
      opportunityId: deal.id, currency: "USD",
      items: [{ description: "Design", quantity: "3", unitPrice: "333.33", taxCode: "VAT16" }, { description: "Licence", quantity: "1", unitPrice: "0.10", discount: "0.10", taxCode: "ZERO" }],
    });
    await setQuotationStatus(prisma, seller, quotation.id, "SENT");
    await setQuotationStatus(prisma, seller, quotation.id, "ACCEPTED");

    await moveOpportunity(prisma, seller, deal.id, { stage: "WON" });
    const invoice = await prisma.invoice.findFirstOrThrow({ include: { items: { orderBy: { position: "asc" } } } });
    expect(invoice.currency).toBe("USD");
    expect(invoice.items.map((i) => i.description)).toEqual(["Design", "Licence"]);
    expect(invoice.subtotal.toFixed(2)).toBe("999.99");
    expect(invoice.tax.toFixed(2)).toBe("160.00");
    expect(invoice.total.toFixed(2)).toBe("1159.99");
  });

  it("does not let a won deal move or change, and needs a reason to lose one", async () => {
    const { seller, deal, organisation } = await setup();
    await expect(moveOpportunity(prisma, seller, deal.id, { stage: "LOST" })).rejects.toThrow(/reason/);
    await moveOpportunity(prisma, seller, deal.id, { stage: "LOST", lostReason: "Budget" });
    expect((await getOpportunity(prisma, deal.id)).lostReason).toBe("Budget");
    await moveOpportunity(prisma, seller, deal.id, { stage: "NEGOTIATION" });
    const reopened = await getOpportunity(prisma, deal.id);
    expect(reopened.lostReason).toBeNull();
    expect(reopened.closedAt).toBeNull();

    await moveOpportunity(prisma, seller, deal.id, { stage: "WON" });
    await expect(moveOpportunity(prisma, seller, deal.id, { stage: "NEW" })).rejects.toThrow(/cannot be moved/);
    await expect(updateOpportunity(prisma, seller, deal.id, { value: "1" })).rejects.toThrow(/cannot be edited/);
    await expect(createProposal(prisma, seller, { opportunityId: deal.id, title: "T", content: "C" })).rejects.toThrow(/closed/);
    await expect(archiveOrganisation(prisma, seller, organisation.id)).resolves.toBeUndefined();
  });

  it("refuses a stale move from a board that was out of date", async () => {
    const { seller, deal } = await setup();
    await moveOpportunity(prisma, seller, deal.id, { stage: "QUALIFIED" });
    await expect(moveOpportunity(prisma, seller, deal.id, { stage: "PROPOSAL", expectedStage: "NEW" })).rejects.toThrow(/moved this deal/);
  });
});

describe("approvals", () => {
  async function wonDeal() {
    const context = await setup();
    await moveOpportunity(prisma, context.seller, context.deal.id, { stage: "WON" });
    const [approval] = await listApprovals(prisma, "PENDING");
    return { ...context, approval };
  }

  it("issues the invoice only when someone else approves", async () => {
    const { seller, finance, approval } = await wonDeal();
    const invoice = () => prisma.invoice.findFirstOrThrow();
    expect((await invoice()).status).toBe("PENDING_APPROVAL");
    expect((await invoice()).issuedAt).toBeNull();

    await decideApproval(prisma, finance, approval.id, { approved: true });
    expect((await invoice()).status).toBe("ISSUED");
    expect((await invoice()).issuedAt).not.toBeNull();
    expect((await invoice()).dueAt).not.toBeNull();
    expect((await listNotifications(prisma, seller.id)).items[0].title).toBe("Request approved");
    expect(await prisma.auditLog.count({ where: { action: "approval.approve", actorId: finance.id } })).toBe(1);
  });

  it("does not let the requester approve their own request, even as Super Admin", async () => {
    const root = await actorFor("root@example.test", ["SUPER_ADMIN"]);
    const organisation = await createOrganisation(prisma, root, { name: "Acme" });
    const deal = await createOpportunity(prisma, root, { organisationId: organisation.id, title: "D", value: "10" });
    await moveOpportunity(prisma, root, deal.id, { stage: "WON" });
    const [approval] = await listApprovals(prisma, "PENDING");
    await expect(decideApproval(prisma, root, approval.id, { approved: true })).rejects.toThrow(/other than the person/);
    expect((await prisma.invoice.findFirstOrThrow()).status).toBe("PENDING_APPROVAL");
  });

  it("requires the permission for the action, not only approvals.decide", async () => {
    const { approval } = await wonDeal();
    const role = await prisma.role.create({ data: { name: "APPROVER_ONLY", permissions: { create: { permission: { connect: { key: "approvals.decide" } } } } } });
    const user = await prisma.user.create({ data: { email: "a@example.test", status: "ACTIVE", roles: { create: { roleId: role.id } } } });
    const actor = (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
    await expect(decideApproval(prisma, actor, approval.id, { approved: true })).rejects.toThrow(/cannot decide/);
  });

  it("can only be decided once, even concurrently", async () => {
    const { finance, approval } = await wonDeal();
    const other = await actorFor("other@example.test", ["FINANCE"]);
    const results = await Promise.allSettled([
      decideApproval(prisma, finance, approval.id, { approved: true }),
      decideApproval(prisma, other, approval.id, { approved: false, note: "No" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(decideApproval(prisma, finance, approval.id, { approved: true })).rejects.toThrow(/already been decided/);
  });

  it("rejecting needs a reason, returns the invoice to draft, and it can be resubmitted", async () => {
    const { seller, finance, approval } = await wonDeal();
    await expect(decideApproval(prisma, finance, approval.id, { approved: false })).rejects.toThrow(/reason/);
    await decideApproval(prisma, finance, approval.id, { approved: false, note: "Wrong amount" });
    const invoice = await prisma.invoice.findFirstOrThrow();
    expect(invoice.status).toBe("DRAFT");
    expect((await listNotifications(prisma, seller.id)).items[0].body).toContain("Wrong amount");

    await submitInvoice(prisma, finance, invoice.id);
    expect((await prisma.invoice.findFirstOrThrow()).status).toBe("PENDING_APPROVAL");
    await expect(submitInvoice(prisma, finance, invoice.id)).rejects.toThrow(/Only a draft/);
    const [next] = await listApprovals(prisma, "PENDING");
    await expect(decideApproval(prisma, finance, next.id, { approved: true })).rejects.toThrow(/other than the person/);
    await decideApproval(prisma, seller, next.id, { approved: true }).catch((e) => expect(String(e)).toMatch(/cannot decide/));
  });

  it("the database itself allows only one pending request per record", async () => {
    const { seller, approval } = await wonDeal();
    await expect(prisma.approvalRequest.create({
      data: { action: approval.action, entityType: approval.entityType, entityId: approval.entityId, summary: "Again", payload: {}, requestedBy: seller.id },
    })).rejects.toThrow();
  });
});

describe("quotations and proposals", () => {
  it("calculates totals on the server with exact decimals", async () => {
    const { seller, deal } = await setup();
    const quotation = await createQuotation(prisma, seller, {
      opportunityId: deal.id,
      items: [{ description: "A", quantity: "3", unitPrice: "333.33", taxCode: "VAT16" }, { description: "B", quantity: "1", unitPrice: "0.10", taxCode: "VAT16" }],
    });
    expect(quotation.subtotal.toFixed(2)).toBe("1000.09");
    expect(quotation.tax.toFixed(2)).toBe("160.02");
    expect(quotation.total.toFixed(2)).toBe("1160.11");
    expect(quotation.number).toMatch(/^QUO-\d{4}-00001$/);
  });

  it("reads the tax rate from configuration, and refuses an unknown or inactive one", async () => {
    const { seller, deal } = await setup();
    await prisma.taxRate.update({ where: { code: "VAT16" }, data: { rate: "0.2000" } });
    const quotation = await createQuotation(prisma, seller, { opportunityId: deal.id, items: [{ description: "A", quantity: "1", unitPrice: "100", taxCode: "VAT16" }] });
    expect(quotation.tax.toFixed(2)).toBe("20.00");
    await expect(createQuotation(prisma, seller, { opportunityId: deal.id, items: [{ description: "A", quantity: "1", unitPrice: "100", taxCode: "NOPE" }] })).rejects.toThrow(/tax rate/);
    await prisma.taxRate.update({ where: { code: "ZERO" }, data: { active: false } });
    await expect(createQuotation(prisma, seller, { opportunityId: deal.id, items: [{ description: "A", quantity: "1", unitPrice: "100", taxCode: "ZERO" }] })).rejects.toThrow(/tax rate/);
  });

  it("refuses a discount larger than the line", async () => {
    const { seller, deal } = await setup();
    await expect(createQuotation(prisma, seller, { opportunityId: deal.id, items: [{ description: "A", quantity: "1", unitPrice: "10", discount: "11", taxCode: "VAT16" }] })).rejects.toThrow(/negative/);
    expect(await prisma.quotation.count()).toBe(0);
  });

  it("enforces the status order, one accepted quotation per deal, and only drafts can be deleted", async () => {
    const { seller, deal } = await setup();
    const make = () => createQuotation(prisma, seller, { opportunityId: deal.id, items: [{ description: "A", quantity: "1", unitPrice: "10", taxCode: "VAT16" }] });
    const first = await make();
    await expect(setQuotationStatus(prisma, seller, first.id, "ACCEPTED")).rejects.toThrow(/cannot become/);
    await setQuotationStatus(prisma, seller, first.id, "SENT");
    await expect(deleteDraftQuotation(prisma, seller, first.id)).rejects.toThrow(/Only a draft/);
    await setQuotationStatus(prisma, seller, first.id, "ACCEPTED");

    const second = await make();
    await setQuotationStatus(prisma, seller, second.id, "SENT");
    await expect(setQuotationStatus(prisma, seller, second.id, "ACCEPTED")).rejects.toThrow(/already accepted/);

    const draft = await make();
    await deleteDraftQuotation(prisma, seller, draft.id);
    expect(await prisma.quotationItem.count({ where: { quotationId: draft.id } })).toBe(0);
  });

  it("freezes a proposal once sent", async () => {
    const { seller, deal } = await setup();
    const proposal = await createProposal(prisma, seller, { opportunityId: deal.id, title: "T", content: "C" });
    await updateProposal(prisma, seller, proposal.id, { content: "Better" });
    const sent = await updateProposal(prisma, seller, proposal.id, { status: "SENT" });
    expect(sent.sentAt).not.toBeNull();
    await expect(updateProposal(prisma, seller, proposal.id, { content: "Changed" })).rejects.toThrow(/Only a draft/);
    await expect(updateProposal(prisma, seller, proposal.id, { status: "DRAFT" })).rejects.toThrow(/cannot become/);
  });
});

describe("forecast", () => {
  it("adds money exactly, keeps currencies apart, and counts only this period's wins", async () => {
    const seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
    const organisation = await createOrganisation(prisma, seller, { name: "Acme" });
    const deal = (title: string, value: string, currency = "KES") => createOpportunity(prisma, seller, { organisationId: organisation.id, title, value, currency });
    await deal("a", "0.10");
    await deal("b", "0.20");
    await deal("usd", "100.00", "USD");
    const won = await deal("won", "1000.00");
    await moveOpportunity(prisma, seller, won.id, { stage: "WON" });
    const old = await deal("old", "5000.00");
    await moveOpportunity(prisma, seller, old.id, { stage: "WON" });
    await prisma.opportunity.update({ where: { id: old.id }, data: { closedAt: new Date("2020-01-15T00:00:00Z") } });
    const lost = await deal("lost", "9999.00");
    await moveOpportunity(prisma, seller, lost.id, { stage: "LOST", lostReason: "x" });

    const now = new Date();
    await createTarget(prisma, seller, { name: "T", periodStart: new Date(now.getTime() - 86400000), periodEnd: new Date(now.getTime() + 86400000), amount: "4000.00" });

    const { rows } = await salesForecast(prisma);
    const kes = rows.find((r) => r.currency === "KES")!;
    // 0.10 + 0.20 is 0.30000000000000004 in floats.
    expect(kes.pipeline).toBe("0.30");
    // 10% of 0.30, rounded to cents.
    expect(kes.weighted).toBe("0.03");
    expect(kes.won).toBe("1000.00");
    expect(kes.target).toBe("4000.00");
    expect(kes.attainmentPercent).toBe(25);
    expect(rows.find((r) => r.currency === "USD")!.pipeline).toBe("100.00");
    expect(rows.find((r) => r.currency === "USD")!.target).toBeNull();
  });

  it("is empty, not invented, when there is nothing to report", async () => {
    expect((await salesForecast(prisma)).rows).toEqual([]);
  });
});

describe("search", () => {
  it("finds CRM and sales records only for roles that may read them", async () => {
    const { seller } = await setup();
    const member = await actorFor("member@example.test", ["TEAM_MEMBER"]);
    const hr = await actorFor("hr@example.test", ["HR"]);
    expect((await globalSearch(prisma, seller, "acme")).map((r) => r.type)).toContain("Organisation");
    expect((await globalSearch(prisma, seller, "website")).map((r) => r.type)).toContain("Deal");
    expect(await globalSearch(prisma, member, "acme")).toEqual([]);
    expect(await globalSearch(prisma, hr, "website")).toEqual([]);
  });
});

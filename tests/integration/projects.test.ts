import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { decideApproval, listApprovals } from "../../packages/services/src/approvals";
import { createOrganisation, createLead, convertLead } from "../../packages/services/src/crm";
import { createExpense, voidExpense, voidInvoice } from "../../packages/services/src/finance";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createCampaign, createContent, getCampaign, updateContent } from "../../packages/services/src/marketing";
import { addAgreement, addPartnerNote, archivePartner, createPartner, getPartner, listPartners } from "../../packages/services/src/partnerships";
import {
  calendarItems, createCalendarEvent, createMilestone, createProject, createTask, deleteCalendarEvent, deleteTask, deleteTimeEntry, listTasks, listTimeEntries, logTime, projectProfitability, setCostRate, updateTask,
} from "../../packages/services/src/projects";
import { createOpportunity, moveOpportunity } from "../../packages/services/src/sales";
import { globalSearch } from "../../packages/services/src/search";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let pm: Actor, member: Actor, hr: Actor, finance: Actor, approver: Actor, seller: Actor, marketer: Actor;
const TODAY = new Date();
const account = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { code } })).id;

async function project() {
  const organisation = await createOrganisation(prisma, seller, { name: "Acme" });
  return createProject(prisma, pm, { name: "Build", organisationId: organisation.id });
}

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  pm = await actorFor("pm@example.test", ["PROJECT_MANAGER"]);
  member = await actorFor("member@example.test", ["TEAM_MEMBER"]);
  hr = await actorFor("hr@example.test", ["HR"]);
  finance = await actorFor("finance@example.test", ["FINANCE"]);
  approver = await actorFor("approver@example.test", ["FINANCE"]);
  seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
  marketer = await actorFor("marketer@example.test", ["MARKETING"]);
});
afterAll(() => prisma.$disconnect());

describe("tasks", () => {
  it("records completion when done and clears it when reopened", async () => {
    const task = await createTask(prisma, pm, { title: "T" });
    const done = await updateTask(prisma, pm, task.id, { status: "DONE" });
    expect(done.completedAt).not.toBeNull();
    const again = await updateTask(prisma, pm, task.id, { status: "DONE" });
    expect(again.completedAt).toEqual(done.completedAt);
    expect((await updateTask(prisma, pm, task.id, { status: "REVIEW" })).completedAt).toBeNull();
  });

  it("a role without project access never sees project tasks", async () => {
    const p = await project();
    await createTask(prisma, pm, { title: "Project task", projectId: p.id });
    const general = await createTask(prisma, hr, { title: "General task" });
    expect((await listTasks(prisma, hr)).map((t) => t.title)).toEqual(["General task"]);
    expect((await listTasks(prisma, member)).map((t) => t.title).sort()).toEqual(["General task", "Project task"]);
    const hidden = await prisma.task.findFirstOrThrow({ where: { title: "Project task" } });
    await expect(updateTask(prisma, hr, hidden.id, { status: "DONE" })).rejects.toThrow(/not found/);
    await expect(deleteTask(prisma, hr, hidden.id)).rejects.toThrow(/not found/);
    await expect(createTask(prisma, hr, { title: "X", projectId: p.id })).rejects.toThrow(/cannot add tasks/);
    await expect(updateTask(prisma, hr, general.id, { projectId: p.id })).rejects.toThrow(/cannot add tasks/);
  });

  it("checks links: a milestone from another project, or a suspended assignee", async () => {
    const p = await project();
    const other = await createProject(prisma, pm, { name: "Other", organisationId: p.organisationId });
    const milestone = await createMilestone(prisma, pm, other.id, { name: "M" });
    await expect(createTask(prisma, pm, { title: "T", projectId: p.id, milestoneId: milestone.id })).rejects.toThrow(/not on this project/);
    await prisma.user.update({ where: { id: member.id }, data: { status: "SUSPENDED" } });
    await expect(createTask(prisma, pm, { title: "T", assigneeId: member.id })).rejects.toThrow(/active user/);
  });

  it("will not delete a task with time logged", async () => {
    const p = await project();
    const task = await createTask(prisma, pm, { title: "T", projectId: p.id });
    await logTime(prisma, member, { projectId: p.id, taskId: task.id, date: TODAY, hours: "1" });
    await expect(deleteTask(prisma, pm, task.id)).rejects.toThrow(/time logged/);
  });
});

describe("time tracking", () => {
  it("logs exact decimal hours for the signed-in person, within a day's limit", async () => {
    const p = await project();
    await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "0.10" });
    await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "0.20" });
    const entries = await listTimeEntries(prisma, { projectId: p.id });
    expect(entries.every((e) => e.userId === member.id)).toBe(true);
    await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "23.70" });
    await expect(logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "0.01" })).rejects.toThrow(/more than 24/);
    await expect(logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "0" })).rejects.toThrow(/above 0/);
    await expect(logTime(prisma, pm, { projectId: p.id, date: TODAY, hours: "24" })).resolves.toBeTruthy();
  });

  it("only the owner or a project manager can delete an entry", async () => {
    const p = await project();
    const entry = await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "1" });
    await expect(deleteTimeEntry(prisma, finance, entry.id)).rejects.toThrow(/your own/);
    await deleteTimeEntry(prisma, pm, entry.id);
    const mine = await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "1" });
    await expect(deleteTimeEntry(prisma, member, mine.id)).resolves.toBeUndefined();
  });

  it("refuses a task from another project", async () => {
    const p = await project();
    const other = await createProject(prisma, pm, { name: "Other", organisationId: p.organisationId });
    const task = await createTask(prisma, pm, { title: "T", projectId: other.id });
    await expect(logTime(prisma, member, { projectId: p.id, taskId: task.id, date: TODAY, hours: "1" })).rejects.toThrow(/not on this project/);
  });

  it("never returns cost rates with time entries", async () => {
    const p = await project();
    await setCostRate(prisma, finance, { userId: member.id, effectiveFrom: new Date("2020-01-01"), hourlyRate: "1234.56" });
    await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "1" });
    expect(JSON.stringify(await listTimeEntries(prisma, { projectId: p.id }))).not.toContain("1234");
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "cost_rate.set" } });
    expect(JSON.stringify(log)).not.toContain("1234");
  });
});

describe("project profitability", () => {
  async function wonProject() {
    const organisation = await createOrganisation(prisma, seller, { name: "Acme" });
    const deal = await createOpportunity(prisma, seller, { organisationId: organisation.id, title: "Deal", value: "100000.00" });
    await moveOpportunity(prisma, seller, deal.id, { stage: "WON" });
    const [approval] = await listApprovals(prisma, "PENDING");
    await decideApproval(prisma, approver, approval.id, { approved: true });
    return prisma.project.findFirstOrThrow({ where: { opportunityId: deal.id } });
  }

  it("takes revenue from the posted journal, excluding VAT", async () => {
    const p = await wonProject();
    const result = await projectProfitability(prisma, p.id);
    expect(result).toMatchObject({ revenue: "100000.00", directCosts: "0.00", labourCost: "0.00", profit: "100000.00", marginPercent: 100 });
  });

  it("shows nothing until the invoice is actually posted", async () => {
    const organisation = await createOrganisation(prisma, seller, { name: "Acme" });
    const deal = await createOpportunity(prisma, seller, { organisationId: organisation.id, title: "Deal", value: "100000.00" });
    await moveOpportunity(prisma, seller, deal.id, { stage: "WON" });
    const p = await prisma.project.findFirstOrThrow({ where: { opportunityId: deal.id } });
    expect((await projectProfitability(prisma, p.id)).revenue).toBe("0.00");
  });

  it("counts tagged expenses without tax, and labour at each person's rate on the day", async () => {
    const p = await wonProject();
    await createExpense(prisma, finance, { accountId: await account("5400"), date: TODAY, description: "Tool", amount: "10000.00", taxCode: "VAT16", projectId: p.id });
    await createExpense(prisma, finance, { accountId: await account("5400"), date: TODAY, description: "Untagged", amount: "999.00", taxCode: "ZERO" });
    await setCostRate(prisma, finance, { userId: member.id, effectiveFrom: new Date("2020-01-01"), hourlyRate: "1000.00" });
    await setCostRate(prisma, finance, { userId: member.id, effectiveFrom: new Date("2099-01-01"), hourlyRate: "9000.00" });
    await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "2.50" });
    const result = await projectProfitability(prisma, p.id);
    expect(result).toMatchObject({ directCosts: "10000.00", labourCost: "2500.00", profit: "87500.00", marginPercent: 87.5, hours: "2.50", unpricedHours: "0.00" });
  });

  it("flags hours with no rate rather than hiding them, and a later rate fixes it", async () => {
    const p = await wonProject();
    await logTime(prisma, member, { projectId: p.id, date: TODAY, hours: "3.00" });
    expect(await projectProfitability(prisma, p.id)).toMatchObject({ labourCost: "0.00", unpricedHours: "3.00", hours: "3.00" });
    await setCostRate(prisma, finance, { userId: member.id, effectiveFrom: new Date("2020-01-01"), hourlyRate: "100.00" });
    expect(await projectProfitability(prisma, p.id)).toMatchObject({ labourCost: "300.00", unpricedHours: "0.00" });
  });

  it("removes reversed documents", async () => {
    const p = await wonProject();
    const expense = await createExpense(prisma, finance, { accountId: await account("5400"), date: TODAY, description: "Tool", amount: "10000.00", taxCode: "ZERO", projectId: p.id });
    expect((await projectProfitability(prisma, p.id)).directCosts).toBe("10000.00");
    await voidExpense(prisma, finance, expense.id, { reason: "Duplicate" });
    expect((await projectProfitability(prisma, p.id)).directCosts).toBe("0.00");
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { projectId: p.id } });
    await voidInvoice(prisma, finance, invoice.id, { reason: "Cancelled" });
    expect(await projectProfitability(prisma, p.id)).toMatchObject({ revenue: "0.00", marginPercent: null });
  });

  it("reports budget remaining in exact decimals", async () => {
    const p = await project();
    await prisma.project.update({ where: { id: p.id }, data: { budget: "0.30" } });
    await createExpense(prisma, finance, { accountId: await account("5400"), date: TODAY, description: "x", amount: "0.10", taxCode: "ZERO", projectId: p.id });
    await createExpense(prisma, finance, { accountId: await account("5400"), date: TODAY, description: "y", amount: "0.20", taxCode: "ZERO", projectId: p.id });
    expect(await projectProfitability(prisma, p.id)).toMatchObject({ directCosts: "0.30", budgetRemaining: "0.00" });
  });
});

describe("calendar", () => {
  const from = new Date(TODAY.getTime() - 86400000);
  const to = new Date(TODAY.getTime() + 86400000);
  const kinds = async (actor: Actor) => (await calendarItems(prisma, actor, { from, to })).map((i) => `${i.kind}:${i.title}`).sort();

  it("shows dated items only from modules the person may read", async () => {
    const p = await project();
    await createTask(prisma, pm, { title: "Project task", projectId: p.id, dueDate: TODAY });
    await createTask(prisma, hr, { title: "General task", dueDate: TODAY });
    await createMilestone(prisma, pm, p.id, { name: "Milestone", dueDate: TODAY });
    await createContent(prisma, marketer, { title: "Post", publishDate: TODAY });
    await createPartner(prisma, seller, { name: "Partner", nextFollowUpAt: TODAY });
    expect(await kinds(hr)).toEqual(["Task:General task"]);
    expect(await kinds(member)).toEqual(["Milestone:Milestone", "Task:General task", "Task:Project task"]);
    expect(await kinds(marketer)).toEqual(["Content:Post", "Task:General task"]);
    expect(await kinds(seller)).toEqual(["Partner follow-up:Partner", "Task:General task"]);
  });

  it("keeps private events private, and only their creator can delete them", async () => {
    const privateEvent = await createCalendarEvent(prisma, pm, { title: "Private", startsAt: TODAY, endsAt: TODAY });
    await createCalendarEvent(prisma, pm, { title: "Shared", startsAt: TODAY, endsAt: TODAY, shared: true });
    expect(await kinds(pm)).toEqual(["Event:Private", "Event:Shared"]);
    expect(await kinds(member)).toEqual(["Event:Shared"]);
    await expect(deleteCalendarEvent(prisma, member, privateEvent.id)).rejects.toThrow(/not found/);
    await expect(createCalendarEvent(prisma, pm, { title: "Bad", startsAt: to, endsAt: from })).rejects.toThrow(/after it starts/);
  });
});

describe("marketing", () => {
  it("reports results from real leads, deals and posted spend, with nothing invented", async () => {
    const campaign = await createCampaign(prisma, marketer, { name: "Launch", budget: "1000.00", leadTarget: 10 });
    const empty = await getCampaign(prisma, campaign.id);
    expect(empty.results).toMatchObject({ leads: 0, converted: 0, wonDeals: 0, wonValueKes: "0.00", spend: "0.00", budgetRemaining: "1000.00" });

    const lead = await createLead(prisma, seller, { name: "Jane", company: "New Co", campaignId: campaign.id });
    await createLead(prisma, seller, { name: "Bob", company: "Other Co", campaignId: campaign.id });
    const { opportunityId } = await convertLead(prisma, seller, lead.id, { title: "Deal", value: "5000.00" });
    await moveOpportunity(prisma, seller, opportunityId, { stage: "WON" });
    const expense = await createExpense(prisma, finance, { accountId: await account("5500"), date: TODAY, description: "Ads", amount: "400.00", taxCode: "VAT16", campaignId: campaign.id });

    let { results } = await getCampaign(prisma, campaign.id);
    expect(results).toMatchObject({ leads: 2, converted: 1, wonDeals: 1, wonValueKes: "5000.00", spend: "400.00", budgetRemaining: "600.00" });
    await voidExpense(prisma, finance, expense.id, { reason: "x" });
    ({ results } = await getCampaign(prisma, campaign.id));
    expect(results.spend).toBe("0.00");
  });

  it("counts won deals in other currencies without adding them to KES", async () => {
    const campaign = await createCampaign(prisma, marketer, { name: "Abroad" });
    const lead = await createLead(prisma, seller, { name: "Jane", company: "New Co", campaignId: campaign.id });
    const { opportunityId } = await convertLead(prisma, seller, lead.id, { title: "Deal", value: "5000.00", currency: "USD" });
    await moveOpportunity(prisma, seller, opportunityId, { stage: "WON" });
    expect((await getCampaign(prisma, campaign.id)).results).toMatchObject({ wonDeals: 1, wonValueKes: "0.00", wonOtherCurrency: 1 });
  });

  it("needs a publish date to schedule content", async () => {
    const item = await createContent(prisma, marketer, { title: "Post" });
    await expect(updateContent(prisma, marketer, item.id, { status: "SCHEDULED" })).rejects.toThrow(/publish date/);
    await expect(updateContent(prisma, marketer, item.id, { status: "SCHEDULED", publishDate: TODAY })).resolves.toBeTruthy();
    await expect(createContent(prisma, marketer, { title: "X", campaignId: "00000000-0000-4000-8000-000000000000" })).rejects.toThrow(/does not exist/);
  });
});

describe("partnerships", () => {
  it("blocks a duplicate name and archives cleanly", async () => {
    const partner = await createPartner(prisma, seller, { name: "Acme Partners Ltd" });
    await expect(createPartner(prisma, seller, { name: "ACME PARTNERS LIMITED" })).rejects.toThrow(/already exists/);
    await archivePartner(prisma, seller, partner.id);
    expect(await listPartners(prisma)).toEqual([]);
    await expect(getPartner(prisma, partner.id)).rejects.toThrow(/not found/);
    await expect(createPartner(prisma, seller, { name: "Acme Partners Ltd" })).resolves.toBeTruthy();
  });

  it("a note moves the follow-up only when given a date", async () => {
    const date = new Date("2030-01-01");
    const partner = await createPartner(prisma, seller, { name: "P", nextFollowUpAt: date });
    await addPartnerNote(prisma, seller, partner.id, { body: "Called" });
    expect((await getPartner(prisma, partner.id)).nextFollowUpAt).toEqual(date);
    const later = new Date("2030-02-01");
    await addPartnerNote(prisma, seller, partner.id, { body: "Again", nextFollowUpAt: later });
    const updated = await getPartner(prisma, partner.id);
    expect(updated.nextFollowUpAt).toEqual(later);
    expect(updated.notesLog).toHaveLength(2);
  });

  it("checks agreement dates and keeps commission exact", async () => {
    const partner = await createPartner(prisma, seller, { name: "P" });
    await expect(addAgreement(prisma, seller, partner.id, { title: "A", startDate: new Date("2030-02-01"), endDate: new Date("2030-01-01") })).rejects.toThrow(/after it starts/);
    const agreement = await addAgreement(prisma, seller, partner.id, { title: "A", commissionRate: "0.1250" });
    expect(agreement.commissionRate?.toFixed(4)).toBe("0.1250");
  });
});

describe("search across modules", () => {
  it("each role finds only its own modules", async () => {
    const p = await project();
    await createTask(prisma, pm, { title: "Needle task", projectId: p.id });
    await createCampaign(prisma, marketer, { name: "Needle campaign" });
    await createPartner(prisma, seller, { name: "Needle partner" });
    const types = async (actor: Actor) => (await globalSearch(prisma, actor, "needle")).map((r) => r.type).sort();
    expect(await types(pm)).toEqual(["Task"]);
    expect(await types(marketer)).toEqual(["Campaign"]);
    expect(await types(seller)).toEqual(["Partner"]);
    expect(await types(hr)).toEqual([]);
  });
});

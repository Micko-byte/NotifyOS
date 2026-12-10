import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createContact, createOrganisation } from "../../packages/services/src/crm";
import { mergeContacts, mergeOrganisations } from "../../packages/services/src/crm-merge";
import { deliverLink, sendNotificationEmails, type EmailMessage } from "../../packages/services/src/email";
import { loadSessionUser } from "../../packages/services/src/identity";
import { configSource, configValue, refreshConfig, resetConfigCache, saveIntegrationValues } from "../../packages/services/src/integration-config";
import { integrationStatuses } from "../../packages/services/src/integrations";
import { notify } from "../../packages/services/src/notifications";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let admin: Actor, sales: Actor;
const env = { ...process.env };

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  resetConfigCache();
  admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
  sales = await actorFor("sales@example.test", ["BUSINESS_DEVELOPMENT"]);
});
afterEach(() => {
  process.env = { ...env };
  resetConfigCache();
});

describe("integration keys saved in the app", () => {
  it("are stored encrypted, override the environment, and can be removed", async () => {
    process.env.PAYSTACK_SECRET_KEY = "from-environment";
    await saveIntegrationValues(prisma, admin, { PAYSTACK_SECRET_KEY: "sk_test_saved_in_app" });
    const row = await prisma.companySetting.findUniqueOrThrow({ where: { key: "integration.PAYSTACK_SECRET_KEY" } });
    expect(row.value).not.toContain("sk_test_saved_in_app");
    expect(configValue("PAYSTACK_SECRET_KEY")).toBe("sk_test_saved_in_app");
    expect(configSource("PAYSTACK_SECRET_KEY")).toBe("app");

    // Another process picks it up from the database.
    resetConfigCache();
    await refreshConfig(prisma);
    expect(configValue("PAYSTACK_SECRET_KEY")).toBe("sk_test_saved_in_app");

    await saveIntegrationValues(prisma, admin, { PAYSTACK_SECRET_KEY: null });
    expect(configValue("PAYSTACK_SECRET_KEY")).toBe("from-environment");
    expect(configSource("PAYSTACK_SECRET_KEY")).toBe("environment");
  });

  it("refuses the keys that start the system, and audits names but never values", async () => {
    await expect(saveIntegrationValues(prisma, admin, { REDIS_URL: "redis://x" } as never)).rejects.toThrow(/cannot be set here/);
    await saveIntegrationValues(prisma, admin, { SMTP_PASSWORD: "hunter2-secret" });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "integration.update" } });
    expect(JSON.stringify(audit.meta)).toContain("SMTP_PASSWORD");
    expect(JSON.stringify(audit.meta)).not.toContain("hunter2-secret");
  });

  it("the status list never contains a secret value, but shows plain settings", async () => {
    await saveIntegrationValues(prisma, admin, { SMTP_HOST: "smtp.example.test", SMTP_PASSWORD: "hunter2-secret", EMAIL_FROM: "ops@example.test" });
    const statuses = integrationStatuses();
    const email = statuses.find((s) => s.key === "email")!;
    expect(email.configured).toBe(true);
    expect(email.fields.find((f) => f.name === "SMTP_HOST")?.value).toBe("smtp.example.test");
    expect(JSON.stringify(statuses)).not.toContain("hunter2-secret");
  });
});

describe("email", () => {
  it("without email set up, links are returned for the admin and nothing is sent", async () => {
    const sent: EmailMessage[] = [];
    const result = await deliverLink("invitation", "new@example.test", "http://x/invite#token=t", new Date(), "Lee", async (m) => { sent.push(m); });
    expect(result).toEqual({ emailed: false, reason: "Email is not set up" });
    expect(sent).toHaveLength(0);
  });

  it("sends invitation links, and reports a failure without throwing", async () => {
    process.env.SMTP_HOST = "smtp.example.test";
    process.env.EMAIL_FROM = "ops@example.test";
    const sent: EmailMessage[] = [];
    expect((await deliverLink("invitation", "new@example.test", "http://x/invite#token=t", new Date(), "Lee", async (m) => { sent.push(m); })).emailed).toBe(true);
    expect(sent[0].to).toBe("new@example.test");
    expect(sent[0].action?.url).toBe("http://x/invite#token=t");
    const failed = await deliverLink("reset", "new@example.test", "http://x", new Date(), null, async () => { throw new Error("boom"); });
    expect(failed.emailed).toBe(false);
  });

  it("groups notifications into one email per person, once, and respects the opt-out", async () => {
    process.env.SMTP_HOST = "smtp.example.test";
    process.env.EMAIL_FROM = "ops@example.test";
    await notify(prisma, { userId: admin.id, title: "Invoice approved", href: "/finance/invoices/1" });
    await notify(prisma, { userId: admin.id, title: "New lead" });
    await notify(prisma, { userId: sales.id, title: "Task assigned" });
    await prisma.user.update({ where: { id: sales.id }, data: { emailNotifications: false } });

    const sent: EmailMessage[] = [];
    const send = async (m: EmailMessage) => { sent.push(m); };
    expect((await sendNotificationEmails(prisma, { baseUrl: "https://os.example.test", send })).sent).toBe(1);
    expect(sent[0].to).toBe("admin@example.test");
    expect(sent[0].subject).toBe("2 new notifications in Notify OS");
    expect(sent[0].paragraphs.join(" ")).toContain("https://os.example.test/finance/invoices/1");

    // A second run sends nothing new.
    expect((await sendNotificationEmails(prisma, { send })).sent).toBe(0);
    expect(sent).toHaveLength(1);
  });
});

describe("merging duplicates", () => {
  it("moves contacts to the kept organisation, fills gaps, and archives the duplicate", async () => {
    const keep = await createOrganisation(prisma, sales, { name: "Safari Logistics" });
    const dupe = await createOrganisation(prisma, sales, { name: "Safari Logistics Ltd", phone: "+254 700 000 001", industry: "Transport", allowDuplicate: true });
    const person = await createContact(prisma, sales, { organisationId: dupe.id, name: "Achieng Otieno", email: "achieng@safari.test" });

    const result = await mergeOrganisations(prisma, sales, { keepId: keep.id, mergeId: dupe.id });
    expect(result.moved.contacts).toBe(1);
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: person.id } })).organisationId).toBe(keep.id);
    const kept = await prisma.organisation.findUniqueOrThrow({ where: { id: keep.id } });
    expect(kept.industry).toBe("Transport");
    expect(kept.phone).toBe("+254 700 000 001");
    const archived = await prisma.organisation.findUniqueOrThrow({ where: { id: dupe.id } });
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.notes).toContain(`Merged into Safari Logistics (${keep.id})`);
    expect(await prisma.auditLog.count({ where: { action: "organisation.merge" } })).toBe(1);

    await expect(mergeOrganisations(prisma, sales, { keepId: keep.id, mergeId: dupe.id })).rejects.toThrow(/already archived/);
    await expect(mergeOrganisations(prisma, sales, { keepId: keep.id, mergeId: keep.id })).rejects.toThrow(/two different/);
  });

  it("merges contacts and keeps the first one's details", async () => {
    const org = await createOrganisation(prisma, sales, { name: "Kisumu Clinics" });
    const keep = await createContact(prisma, sales, { organisationId: org.id, name: "Peter Ochieng", email: "peter@kisumu.test" });
    const dupe = await createContact(prisma, sales, { organisationId: org.id, name: "P. Ochieng", email: "peter@kisumu.test", phone: "+254 711 000 002", jobTitle: "Director", allowDuplicate: true });
    await mergeContacts(prisma, sales, { keepId: keep.id, mergeId: dupe.id });
    const kept = await prisma.contact.findUniqueOrThrow({ where: { id: keep.id } });
    expect(kept.name).toBe("Peter Ochieng");
    expect(kept.jobTitle).toBe("Director");
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: dupe.id } })).archivedAt).not.toBeNull();
  });

  it("needs CRM edit permission", async () => {
    const finance = await actorFor("finance@example.test", ["FINANCE"]);
    const a = await createOrganisation(prisma, sales, { name: "Alpha" });
    const b = await createOrganisation(prisma, sales, { name: "Alpha Ltd", allowDuplicate: true });
    await expect(mergeOrganisations(prisma, finance, { keepId: a.id, mergeId: b.id })).rejects.toThrow(/permission/);
  });
});

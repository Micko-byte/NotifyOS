import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  addVersion, archiveDocument, downloadVersion, getDocument, listDocuments, reindexDocument, searchDocuments, setApprovedForAi, updateDocument, uploadDocument,
} from "../../packages/services/src/documents";
import type { Embedder } from "../../packages/services/src/embeddings";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createEmployee, decideLeave, getEmployee, listEmployees, listLeave, readSensitive, requestLeave, updateEmployee, writeSensitive } from "../../packages/services/src/people";
import { ROLE_PERMISSIONS } from "../../packages/services/src/permissions";
import { globalSearch } from "../../packages/services/src/search";
import { makeDocx, makePdf, makeText } from "../support/files";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let root: Actor, founder: Actor, marketer: Actor, member: Actor, hr: Actor, finance: Actor;
const upload = (actor: Actor, title: string, text: string, extra = {}, embedder?: Embedder) =>
  uploadDocument(prisma, actor, { filename: `${title}.txt`, bytes: makeText(text), title, ...extra }, embedder);
const titles = (rows: { title: string }[]) => rows.map((r) => r.title).sort();
const hits = async (actor: Actor, query: string, options = {}) => (await searchDocuments(prisma, actor, { query, ...options })).results.map((r) => r.title).sort();

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  root = await actorFor("root@example.test", ["SUPER_ADMIN"]);
  founder = await actorFor("founder@example.test", ["FOUNDER_DIRECTOR"]);
  marketer = await actorFor("marketer@example.test", ["MARKETING"]);
  member = await actorFor("member@example.test", ["TEAM_MEMBER"]);
  hr = await actorFor("hr@example.test", ["HR"]);
  finance = await actorFor("finance@example.test", ["FINANCE"]);
});
afterAll(() => prisma.$disconnect());

describe("uploading and versions", () => {
  it("stores, parses and returns the exact bytes, without loading them into listings", async () => {
    const bytes = makePdf(["The travel policy applies", "Mileage is reimbursed monthly"]);
    const document = await uploadDocument(prisma, marketer, { filename: "travel.pdf", bytes, title: "Travel" });
    const file = await downloadVersion(prisma, marketer, document.id);
    expect(Buffer.compare(file.content, Buffer.from(bytes))).toBe(0);
    expect(file.mimeType).toBe("application/pdf");
    expect(JSON.stringify(await listDocuments(prisma, marketer))).not.toContain("content");
    const detail = await getDocument(prisma, marketer, document.id);
    expect(detail.versions[0]).toMatchObject({ version: 1, parseStatus: "PARSED", embedStatus: "NOT_CONFIGURED" });
    expect(detail.versions[0].sha256).toHaveLength(64);
  });

  it("needs documents.write, and audits uploads and downloads", async () => {
    await expect(upload(member, "No", "text")).rejects.toThrow(/permission/);
    const document = await upload(marketer, "Yes", "text");
    await downloadVersion(prisma, member, document.id);
    expect(await prisma.auditLog.count({ where: { action: "document.upload", entityId: document.id, actorId: marketer.id } })).toBe(1);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "document.download", entityId: document.id } });
    expect(log.actorId).toBe(member.id);
  });

  it("refuses a bad file and leaves nothing behind", async () => {
    await expect(uploadDocument(prisma, marketer, { filename: "a.pdf", bytes: new Uint8Array([0x4d, 0x5a]) })).rejects.toThrow(/not a valid/);
    expect(await prisma.document.count()).toBe(0);
    expect(await prisma.documentBlob.count()).toBe(0);
  });

  it("keeps a corrupt or unsearchable file, and says so", async () => {
    const corrupt = await uploadDocument(prisma, marketer, { filename: "bad.pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.4 not really")) });
    expect((await getDocument(prisma, marketer, corrupt.id)).versions[0]).toMatchObject({ parseStatus: "FAILED", parseError: expect.stringContaining("could not be read") });
    const image = await uploadDocument(prisma, marketer, { filename: "logo.png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]) });
    expect((await getDocument(prisma, marketer, image.id)).versions[0].parseStatus).toBe("UNSUPPORTED");
    await expect(downloadVersion(prisma, marketer, corrupt.id)).resolves.toBeTruthy();
  });

  it("numbers versions, keeps old ones, and searches only the current one", async () => {
    const document = await upload(marketer, "Handbook", "Original wording about bicycles");
    expect(await hits(marketer, "bicycles")).toEqual(["Handbook"]);
    const v2 = await addVersion(prisma, marketer, document.id, { filename: "handbook.txt", bytes: makeText("Replacement wording about canoes") });
    expect(await hits(marketer, "bicycles")).toEqual([]);
    expect(await hits(marketer, "canoes")).toEqual(["Handbook"]);
    const detail = await getDocument(prisma, marketer, document.id);
    expect(detail.versions.map((v) => v.version)).toEqual([2, 1]);
    expect(detail.currentVersionId).toBe(v2.versionId);
    const old = await downloadVersion(prisma, marketer, document.id, detail.versions[1].id);
    expect(old.content.toString()).toContain("bicycles");
  });

  it("numbers concurrent versions without clashing", async () => {
    const document = await upload(marketer, "Busy", "one");
    await Promise.all([1, 2, 3].map((n) => addVersion(prisma, marketer, document.id, { filename: "b.txt", bytes: makeText(`v${n}`) })));
    expect((await getDocument(prisma, marketer, document.id)).versions.map((v) => v.version)).toEqual([4, 3, 2, 1]);
  });

  it("cannot download another document's version through this one", async () => {
    const mine = await upload(marketer, "Mine", "mine");
    const secret = await upload(marketer, "Secret", "secret", { visibility: "ROLES", roleIds: [(await prisma.role.findUniqueOrThrow({ where: { name: "MARKETING" } })).id] });
    const secretVersion = (await prisma.document.findUniqueOrThrow({ where: { id: secret.id } })).currentVersionId!;
    await expect(downloadVersion(prisma, member, mine.id, secretVersion)).rejects.toThrow(/does not exist/);
  });
});

describe("document access", () => {
  async function fixture() {
    const marketingRole = await prisma.role.findUniqueOrThrow({ where: { name: "MARKETING" } });
    const open = await upload(marketer, "Open", "shared needle");
    const restricted = await upload(marketer, "Restricted", "shared needle", { visibility: "ROLES", roleIds: [marketingRole.id] });
    const employee = await createEmployee(prisma, hr, { fullName: "Jane Doe" });
    const contract = await uploadDocument(prisma, hr, { filename: "contract.txt", bytes: makeText("shared needle in a contract"), title: "Contract", employeeId: employee.id });
    return { open, restricted, contract };
  }

  it("the list, the page, downloads and search all agree on who can see what", async () => {
    const { restricted, contract } = await fixture();
    for (const [actor, expected] of [
      [marketer, ["Open", "Restricted"]],
      [member, ["Open"]],
      [finance, ["Open"]],
      [founder, ["Open"]],
      [hr, ["Contract", "Open"]],
      [root, ["Contract", "Open", "Restricted"]],
    ] as [Actor, string[]][]) {
      expect(titles(await listDocuments(prisma, actor)), actor.email).toEqual(expected);
      expect(await hits(actor, "needle"), actor.email).toEqual(expected);
      expect((await globalSearch(prisma, actor, "Restricted")).some((r) => r.type === "Document"), actor.email).toBe(expected.includes("Restricted"));
    }
    await expect(getDocument(prisma, member, restricted.id)).rejects.toThrow(/not found/);
    await expect(downloadVersion(prisma, member, restricted.id)).rejects.toThrow(/not found/);
    await expect(getDocument(prisma, founder, contract.id)).rejects.toThrow(/not found/);
    await expect(downloadVersion(prisma, finance, contract.id)).rejects.toThrow(/not found/);
  });

  it("the owner keeps access to a restricted document without the role", async () => {
    const hrRole = await prisma.role.findUniqueOrThrow({ where: { name: "HR" } });
    const document = await upload(marketer, "Own", "text", { visibility: "ROLES", roleIds: [hrRole.id] });
    await expect(getDocument(prisma, marketer, document.id)).resolves.toBeTruthy();
    await expect(getDocument(prisma, member, document.id)).rejects.toThrow(/not found/);
  });

  it("a role with no document permission sees nothing", async () => {
    const service = await actorFor("service@example.test", ["AI_SERVICE"]);
    await fixture();
    expect(await listDocuments(prisma, service)).toEqual([]);
    expect((await searchDocuments(prisma, service, { query: "needle" })).results).toEqual([]);
  });

  it("archiving removes a document from everywhere", async () => {
    const document = await upload(marketer, "Old", "ancient needle");
    await setApprovedForAi(prisma, founder, document.id, true);
    await archiveDocument(prisma, marketer, document.id);
    expect(await listDocuments(prisma, marketer)).toEqual([]);
    expect(await hits(marketer, "needle")).toEqual([]);
    await expect(downloadVersion(prisma, marketer, document.id)).rejects.toThrow(/not found/);
  });

  it("changing access takes effect straight away", async () => {
    const document = await upload(marketer, "Open", "text");
    await expect(updateDocument(prisma, marketer, document.id, { visibility: "ROLES", roleIds: [] })).rejects.toThrow(/at least one role/);
    await expect(updateDocument(prisma, member, document.id, { title: "Hacked" })).rejects.toThrow(/permission/);
    const marketingRole = await prisma.role.findUniqueOrThrow({ where: { name: "MARKETING" } });
    await updateDocument(prisma, marketer, document.id, { visibility: "ROLES", roleIds: [marketingRole.id] });
    await expect(getDocument(prisma, member, document.id)).rejects.toThrow(/not found/);
  });
});

describe("AI access", () => {
  it("agents only read approved documents, and only within the person's own access", async () => {
    const marketingRole = await prisma.role.findUniqueOrThrow({ where: { name: "MARKETING" } });
    const approved = await upload(marketer, "Approved", "agent needle");
    await upload(marketer, "Unapproved", "agent needle");
    const restricted = await upload(marketer, "ApprovedRestricted", "agent needle", { visibility: "ROLES", roleIds: [marketingRole.id] });
    await setApprovedForAi(prisma, founder, approved.id, true);
    await setApprovedForAi(prisma, root, restricted.id, true);
    expect(await hits(marketer, "needle", { forAgent: true })).toEqual(["Approved", "ApprovedRestricted"]);
    expect(await hits(member, "needle", { forAgent: true })).toEqual(["Approved"]);
    expect(await hits(member, "needle")).toEqual(["Approved", "Unapproved"]);
  });

  it("only documents.approve can approve", async () => {
    const document = await upload(marketer, "Doc", "text");
    await expect(setApprovedForAi(prisma, marketer, document.id, true)).rejects.toThrow(/permission/);
    await setApprovedForAi(prisma, founder, document.id, true);
    const stored = await prisma.document.findUniqueOrThrow({ where: { id: document.id } });
    expect(stored.approvedForAiBy).toBe(founder.id);
    expect(await prisma.auditLog.count({ where: { action: "document.ai_approve", entityId: document.id } })).toBe(1);
  });

  it("a new version withdraws approval, because what was approved has changed", async () => {
    const document = await upload(marketer, "Doc", "approved needle");
    await setApprovedForAi(prisma, founder, document.id, true);
    expect(await hits(marketer, "needle", { forAgent: true })).toEqual(["Doc"]);
    await addVersion(prisma, marketer, document.id, { filename: "d.txt", bytes: makeText("changed needle") });
    expect(await hits(marketer, "needle", { forAgent: true })).toEqual([]);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: document.id } })).approvedForAi).toBe(false);
  });

  it("HR documents can never be approved or reach an agent, even for a Super Admin, and are never embedded", async () => {
    const embedder = vi.fn(async (texts: string[]) => texts.map(() => [1, 0]));
    const employee = await createEmployee(prisma, hr, { fullName: "Jane" });
    const contract = await uploadDocument(prisma, hr, { filename: "c.txt", bytes: makeText("salary needle"), title: "Contract", employeeId: employee.id }, embedder);
    expect(embedder).not.toHaveBeenCalled();
    await expect(setApprovedForAi(prisma, root, contract.id, true)).rejects.toThrow(/never be approved/);
    await prisma.document.update({ where: { id: contract.id }, data: { approvedForAi: true } });
    expect(await hits(root, "needle", { forAgent: true })).toEqual([]);
    await expect(reindexDocument(prisma, root, contract.id, embedder)).rejects.toThrow(/not embedded/);
  });
});

describe("search with citations", () => {
  it("cites the document, version and page, and highlights the match", async () => {
    await uploadDocument(prisma, marketer, { filename: "policy.pdf", title: "Policy", bytes: makePdf(["Nothing relevant here", "Mileage is reimbursed monthly by finance"]) });
    const { results, mode, notice } = await searchDocuments(prisma, marketer, { query: "reimbursed" });
    expect(mode).toBe("keyword");
    expect(notice).toContain("OPENAI_API_KEY");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ title: "Policy", version: 1, filename: "policy.pdf", page: 2 });
    expect(results[0].snippet).toContain("<<reimbursed>>");
  });

  it("finds word variations in a Word file, and cites a section where there are no pages", async () => {
    await uploadDocument(prisma, marketer, { filename: "guide.docx", title: "Guide", bytes: await makeDocx(["Employees must submit claims quarterly"]) });
    const { results } = await searchDocuments(prisma, marketer, { query: "submitting claim" });
    expect(results[0]).toMatchObject({ title: "Guide", page: null, chunk: 1 });
  });

  it("copes with awkward queries", async () => {
    await upload(marketer, "Doc", "ordinary text");
    for (const query of ["' OR 1=1 --", "%", "\"unclosed", "a & b | !c", "()", "-"]) {
      await expect(searchDocuments(prisma, marketer, { query }), query).resolves.toBeTruthy();
    }
  });

  it("adds vector results when embeddings exist, finding meaning without shared words", async () => {
    const embedder: Embedder = async (texts) => texts.map((text) => (/car|automobile/i.test(text) ? [1, 0] : [0, 1]));
    await upload(marketer, "Vehicles", "Rules for each automobile in the fleet", {}, embedder);
    await upload(marketer, "Other", "Rules for stationery", {}, embedder);
    const { results, mode, notice } = await searchDocuments(prisma, marketer, { query: "car" }, embedder);
    expect(mode).toBe("hybrid");
    expect(notice).toBeNull();
    expect(results.map((r) => r.title)).toEqual(["Vehicles"]);
    expect((await prisma.documentChunk.findFirstOrThrow()).embedding.length).toBe(2);
  });

  it("vector search obeys access rules too", async () => {
    const embedder: Embedder = async (texts) => texts.map(() => [1, 0]);
    const marketingRole = await prisma.role.findUniqueOrThrow({ where: { name: "MARKETING" } });
    await upload(marketer, "Hidden", "words", { visibility: "ROLES", roleIds: [marketingRole.id] }, embedder);
    expect((await searchDocuments(prisma, member, { query: "anything" }, embedder)).results).toEqual([]);
    expect((await searchDocuments(prisma, marketer, { query: "anything" }, embedder)).results.map((r) => r.title)).toEqual(["Hidden"]);
  });

  it("a failed embedding keeps the document, says why, can be retried, and search falls back", async () => {
    const failing: Embedder = async () => { throw new Error("provider down"); };
    const document = await upload(marketer, "Doc", "resilient text", {}, failing);
    expect((await getDocument(prisma, marketer, document.id)).versions[0]).toMatchObject({ embedStatus: "FAILED", embedError: "provider down" });
    const search = await searchDocuments(prisma, marketer, { query: "resilient" }, failing);
    expect(search.mode).toBe("keyword");
    expect(search.notice).toContain("unavailable");
    expect(search.results).toHaveLength(1);
    const retried = await reindexDocument(prisma, marketer, document.id, async (texts) => texts.map(() => [1]));
    expect(retried.embedStatus).toBe("DONE");
  });
});

describe("HR records", () => {
  const SECRET = { nationalId: "12345678", kraPin: "A001234567Z", bankAccount: "0100200300", salary: "250000.00" };

  it("every role without HR permission is refused in the service itself", async () => {
    const employee = await createEmployee(prisma, hr, { fullName: "Jane" });
    for (const actor of [founder, marketer, member, finance]) {
      await expect(listEmployees(prisma, actor), actor.email).rejects.toThrow(/permission/);
      await expect(getEmployee(prisma, actor, employee.id), actor.email).rejects.toThrow(/permission/);
      await expect(readSensitive(prisma, actor, employee.id), actor.email).rejects.toThrow(/permission/);
      await expect(createEmployee(prisma, actor, { fullName: "X" }), actor.email).rejects.toThrow(/permission/);
      await expect(listLeave(prisma, actor), actor.email).rejects.toThrow(/permission/);
      expect((await globalSearch(prisma, actor, "Jane")).filter((r) => r.type === "Employee"), actor.email).toEqual([]);
    }
    expect((await globalSearch(prisma, hr, "Jane")).filter((r) => r.type === "Employee")).toHaveLength(1);
  });

  it("no role but HR and Super Admin holds any HR permission", () => {
    for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
      if (role === "HR" || role === "SUPER_ADMIN") continue;
      expect(permissions.filter((p) => p.startsWith("hr.")), role).toEqual([]);
    }
    expect(ROLE_PERMISSIONS.AI_SERVICE).toEqual([]);
  });

  it("sensitive fields are encrypted at rest, absent from normal reads, and audited without values", async () => {
    const { id } = await createEmployee(prisma, hr, { fullName: "Jane" });
    await writeSensitive(prisma, hr, id, SECRET);
    const raw = JSON.stringify(await prisma.$queryRaw`SELECT * FROM "Employee" WHERE "id" = ${id}::uuid`);
    for (const value of Object.values(SECRET)) expect(raw).not.toContain(value);

    const normal = await getEmployee(prisma, hr, id);
    expect(normal.hasSensitive).toBe(true);
    expect(JSON.stringify(normal)).not.toContain("sensitive\":\"");
    expect(JSON.stringify(await listEmployees(prisma, hr))).not.toContain("0100200300");

    expect(await readSensitive(prisma, hr, id)).toMatchObject(SECRET);
    await writeSensitive(prisma, hr, id, { salary: "300000.00" });
    expect(await readSensitive(prisma, hr, id)).toMatchObject({ ...SECRET, salary: "300000.00" });

    const logs = await prisma.auditLog.findMany({ where: { entityId: id } });
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["employee.view", "employee.sensitive_read", "employee.sensitive_write"]));
    expect(JSON.stringify(logs)).not.toContain("250000");
    expect(JSON.stringify(logs)).not.toContain("0100200300");
  });

  it("hr.read alone cannot open sensitive fields", async () => {
    const { id } = await createEmployee(prisma, hr, { fullName: "Jane" });
    const role = await prisma.role.create({ data: { name: "HR_VIEWER", permissions: { create: { permission: { connect: { key: "hr.read" } } } } } });
    const user = await prisma.user.create({ data: { email: "v@example.test", status: "ACTIVE", roles: { create: { roleId: role.id } } } });
    const viewer = (await loadSessionUser(prisma, user.id, 0))!;
    await expect(getEmployee(prisma, viewer, id)).resolves.toBeTruthy();
    await expect(readSensitive(prisma, viewer, id)).rejects.toThrow(/permission/);
    await expect(writeSensitive(prisma, viewer, id, { salary: "1" })).rejects.toThrow(/permission/);
  });

  it("refuses to store sensitive data with a bad key, naming the variable, not the value", async () => {
    const { id } = await createEmployee(prisma, hr, { fullName: "Jane" });
    const before = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = "short-key-1234";
    const error = await writeSensitive(prisma, hr, id, SECRET).catch((e) => e);
    process.env.ENCRYPTION_KEY = before;
    expect(error.code).toBe("not_configured");
    expect(error.message).toContain("ENCRYPTION_KEY");
    expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).sensitive).toBeNull();
    // A readable key restores access; nothing was half-written.
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
    await expect(readSensitive(prisma, hr, id)).resolves.toEqual({});
    process.env.ENCRYPTION_KEY = before;
  });

  it("gives gap-free employee numbers and links one user to one employee", async () => {
    const first = await createEmployee(prisma, hr, { fullName: "A", userId: member.id });
    expect(first.employeeNumber).toMatch(/^EMP-\d{4}-00001$/);
    await expect(createEmployee(prisma, hr, { fullName: "B", userId: member.id })).rejects.toThrow(/already linked/);
    const second = await createEmployee(prisma, hr, { fullName: "B" });
    await expect(updateEmployee(prisma, hr, second.id, { userId: member.id })).rejects.toThrow(/already linked/);
  });
});

describe("leave", () => {
  const day = (n: number) => new Date(Date.UTC(2030, 0, n));

  it("refuses overlaps, backwards dates and leavers; rejected leave frees the dates", async () => {
    const { id } = await createEmployee(prisma, hr, { fullName: "Jane" });
    await expect(requestLeave(prisma, hr, { employeeId: id, type: "Annual", startDate: day(5), endDate: day(1) })).rejects.toThrow(/on or after/);
    const first = await requestLeave(prisma, hr, { employeeId: id, type: "Annual", startDate: day(1), endDate: day(5) });
    await expect(requestLeave(prisma, hr, { employeeId: id, type: "Sick", startDate: day(5), endDate: day(6) })).rejects.toThrow(/overlaps/);
    await decideLeave(prisma, hr, first.id, { approved: false, note: "Busy" });
    await expect(requestLeave(prisma, hr, { employeeId: id, type: "Sick", startDate: day(5), endDate: day(6) })).resolves.toBeTruthy();
    await updateEmployee(prisma, hr, id, { status: "TERMINATED" });
    await expect(requestLeave(prisma, hr, { employeeId: id, type: "Annual", startDate: day(20), endDate: day(21) })).rejects.toThrow(/has left/);
  });

  it("nobody can decide their own, rejecting needs a reason, and it can be decided once", async () => {
    const { id } = await createEmployee(prisma, hr, { fullName: "HR Person", userId: hr.id });
    const own = await requestLeave(prisma, hr, { employeeId: id, type: "Annual", startDate: day(1), endDate: day(2) });
    await expect(decideLeave(prisma, hr, own.id, { approved: true })).rejects.toThrow(/your own/);
    await expect(decideLeave(prisma, root, own.id, { approved: false })).rejects.toThrow(/reason/);
    await decideLeave(prisma, root, own.id, { approved: true });
    await expect(decideLeave(prisma, root, own.id, { approved: false, note: "No" })).rejects.toThrow(/already been decided/);
  });
});

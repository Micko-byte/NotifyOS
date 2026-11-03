import { expect, test, type Browser, type Page } from "@playwright/test";
import { makeDocx, makePdf } from "../support/files";
import { E2E_PASSWORD } from "./global-setup";

const BASE = "http://localhost:3100";
const ADMIN = "shell-admin@notify.test";
const PM = "shell-pm@notify.test";
const MARKETER = "shell-marketing@notify.test";
const FINANCE = "shell-finance@notify.test";
const SELLER = "shell-sales@notify.test";
const HR = "shell-hr@notify.test";
const MEMBER = "shell-member@notify.test";
const ORIGIN = { Origin: BASE };
const TODAY = new Date().toISOString().slice(0, 10);

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
}

async function session(browser: Browser, email: string) {
  const context = await browser.newContext({ baseURL: BASE });
  const page = await context.newPage();
  await login(page, email);
  return { context, page };
}

const dialog = (page: Page) => page.getByRole("dialog");

test.describe.serial("projects", () => {
  let projectUrl = "";

  test("a project gets tasks, a board, milestones and time", async ({ browser }) => {
    const admin = await session(browser, ADMIN);
    await admin.page.request.post("/api/v1/organisations", { data: { name: "Delivery Client Ltd" }, headers: ORIGIN });
    await admin.context.close();

    const { page, context } = await session(browser, PM);
    await page.goto("/projects");
    await page.getByRole("button", { name: "New project" }).click();
    await dialog(page).getByLabel("Name").fill("Portal build");
    await dialog(page).getByLabel("Client").selectOption({ label: "Delivery Client Ltd" });
    await dialog(page).getByLabel("Budget in KES").fill("500000");
    await dialog(page).getByRole("button", { name: "Create project" }).click();
    await page.getByRole("link", { name: "Portal build" }).click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
    projectUrl = new URL(page.url()).pathname;

    await page.getByRole("button", { name: "New milestone" }).click();
    await dialog(page).getByLabel("Name").fill("Design signed off");
    await dialog(page).getByRole("button", { name: "Create milestone" }).click();
    await expect(page.getByTestId("milestone-Design signed off")).toBeVisible();

    await page.getByRole("button", { name: "New task" }).click();
    await dialog(page).getByLabel("Title").fill("Wireframes");
    await dialog(page).getByLabel("Milestone").selectOption({ label: "Design signed off" });
    await dialog(page).getByRole("button", { name: "Create task" }).click();
    const card = page.getByTestId("task-Wireframes");
    await expect(page.getByTestId("tasks-TODO").getByTestId("task-Wireframes")).toBeVisible();
    await expect(card).toContainText("Design signed off");

    await card.dragTo(page.getByTestId("tasks-IN_PROGRESS"));
    await expect(page.getByTestId("tasks-IN_PROGRESS").getByTestId("task-Wireframes")).toBeVisible();
    await page.getByLabel("Move Wireframes").selectOption("DONE");
    await expect(page.getByTestId("tasks-DONE").getByTestId("task-Wireframes")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("tasks-DONE").getByTestId("task-Wireframes")).toBeVisible();

    await page.getByTestId("milestone-Design signed off").getByRole("button", { name: "Mark done" }).click();
    await expect(page.getByTestId("milestone-Design signed off")).toContainText("Done");

    await page.getByRole("button", { name: "Log time" }).click();
    await dialog(page).getByLabel("Hours").fill("2.5");
    await dialog(page).getByLabel("Task").selectOption({ label: "Wireframes" });
    await dialog(page).getByRole("button", { name: "Log time" }).click();
    await expect(page.getByRole("row", { name: /Wireframes/ })).toContainText("2.5");
    await context.close();
  });

  test("profitability shows to Finance, not to a project manager, and flags missing rates", async ({ browser }) => {
    const pm = await session(browser, PM);
    await pm.page.goto(projectUrl);
    await expect(pm.page.getByText("Needs Finance access.")).toBeVisible();
    const id = projectUrl.split("/").pop();
    expect((await pm.page.request.get(`/api/v1/projects/${id}/profitability`)).status()).toBe(403);
    expect((await pm.page.request.get("/api/v1/cost-rates")).status()).toBe(403);
    await pm.context.close();

    const finance = await session(browser, FINANCE);
    await finance.page.goto(projectUrl);
    const panel = finance.page.getByTestId("profitability");
    await expect(panel).toContainText("2.50 logged hours have no cost rate");

    await finance.page.goto("/finance/settings");
    await finance.page.getByRole("button", { name: "Set cost rate" }).click();
    await dialog(finance.page).getByLabel("Person").selectOption({ label: PM });
    await dialog(finance.page).getByLabel("KES per hour").fill("1000");
    await dialog(finance.page).getByLabel("From date").fill("2020-01-01");
    await dialog(finance.page).getByRole("button", { name: "Save rate" }).click();
    await expect(finance.page.getByRole("cell", { name: "KES 1,000.00" })).toBeVisible();

    await finance.page.goto(projectUrl);
    await expect(panel).not.toContainText("no cost rate");
    await expect(finance.page.getByTestId("project-profit")).toContainText("-KES 2,500.00");
    await finance.context.close();
  });

  test("tasks and the calendar show the person's own work", async ({ browser }) => {
    const { page, context } = await session(browser, MEMBER);
    await page.goto("/tasks");
    await page.getByRole("button", { name: "New task" }).click();
    await dialog(page).getByLabel("Title").fill("Submit timesheet");
    await dialog(page).getByLabel("Assigned to").selectOption({ label: MEMBER });
    await dialog(page).getByLabel("Due date").fill(TODAY);
    await dialog(page).getByRole("button", { name: "Create task" }).click();
    await expect(page.getByTestId("task-Submit timesheet")).toBeVisible();

    await page.goto("/tasks/calendar");
    await expect(page.getByTestId("calendar-list")).toContainText("Submit timesheet");
    await page.getByRole("button", { name: "New event" }).click();
    await dialog(page).getByLabel("Title").fill("Team lunch");
    await dialog(page).getByLabel("Who can see it?").selectOption("yes");
    await dialog(page).getByRole("button", { name: "Create event" }).click();
    await expect(page.getByTestId("calendar-list")).toContainText("Team lunch");
    await expect(page.getByTestId(`day-${TODAY}`)).toContainText("Team lunch");
    await context.close();

    const other = await session(browser, HR);
    await other.page.goto("/tasks/calendar");
    await expect(other.page.getByTestId("calendar-list")).toContainText("Team lunch");
    await expect(other.page.getByTestId("calendar-list")).toContainText("Submit timesheet");
    await other.context.close();
  });
});

test.describe.serial("marketing and partnerships", () => {
  test("a campaign shows real results", async ({ browser }) => {
    const { page, context } = await session(browser, MARKETER);
    await page.goto("/marketing");
    await page.getByRole("button", { name: "New campaign" }).click();
    await dialog(page).getByLabel("Name").fill("Q4 Launch");
    await dialog(page).getByLabel("Budget in KES").fill("20000");
    await dialog(page).getByRole("button", { name: "Create campaign" }).click();
    await page.getByRole("link", { name: "Q4 Launch" }).click();
    await expect(page.getByTestId("campaign-Leads")).toHaveText("0");
    await expect(page.getByTestId("campaign-Spend,")).toHaveText("KES 0.00");

    await page.getByRole("button", { name: "New content" }).click();
    await dialog(page).getByLabel("Title").fill("Launch post");
    await dialog(page).getByLabel("Status").selectOption("SCHEDULED");
    await dialog(page).getByRole("button", { name: "Create content" }).click();
    await expect(page.getByText("Launch post")).toBeVisible();
    await context.close();

    const seller = await session(browser, SELLER);
    await seller.page.goto("/crm/leads");
    await seller.page.getByRole("button", { name: "New lead" }).click();
    await dialog(seller.page).getByLabel("Person's name").fill("Campaign Lead");
    await dialog(seller.page).getByLabel("Campaign").selectOption({ label: "Q4 Launch" });
    await dialog(seller.page).getByRole("button", { name: "Create lead" }).click();
    await expect(seller.page.getByTestId("lead-Campaign Lead")).toBeVisible();
    await seller.context.close();

    const again = await session(browser, MARKETER);
    await again.page.goto("/marketing");
    await again.page.getByRole("link", { name: "Q4 Launch" }).click();
    await expect(again.page.getByTestId("campaign-Leads")).toHaveText("1");
    await again.context.close();
  });

  test("partners track agreements and follow-ups", async ({ page }) => {
    await login(page, SELLER);
    await page.goto("/partnerships");
    await page.getByRole("button", { name: "New partner" }).click();
    await dialog(page).getByLabel("Name").fill("Referral Partners Ltd");
    await dialog(page).getByLabel("Next follow-up").fill("2020-01-01");
    await dialog(page).getByRole("button", { name: "Create partner" }).click();
    const row = page.getByTestId("partner-Referral Partners Ltd");
    await expect(row).toContainText("Overdue");
    await row.getByRole("link").click();
    await page.getByRole("button", { name: "Add agreement" }).click();
    await dialog(page).getByLabel("Title").fill("Referral agreement");
    await dialog(page).getByLabel("Commission as a fraction").fill("0.1");
    await dialog(page).getByRole("button", { name: "Save agreement" }).click();
    await expect(page.getByText("10% commission")).toBeVisible();
    await page.getByRole("button", { name: "Add note" }).click();
    await dialog(page).getByLabel("Note").fill("Spoke to their director");
    await dialog(page).getByLabel("Next follow-up").fill("2099-01-01");
    await dialog(page).getByRole("button", { name: "Save note" }).click();
    await expect(page.getByTestId("next-follow-up")).toContainText("2099-01-01");
    await expect(page.getByTestId("next-follow-up")).not.toContainText("Overdue");
  });
});

test.describe.serial("people", () => {
  let employeeUrl = "";

  test("HR records stay out of everyone else's reach", async ({ browser }) => {
    const { page, context } = await session(browser, HR);
    await page.goto("/people");
    await page.getByRole("button", { name: "New employee" }).click();
    await dialog(page).getByLabel("Full name").fill("Wanjiku Kamau");
    await dialog(page).getByLabel("Job title").fill("Engineer");
    await dialog(page).getByRole("button", { name: "Create employee" }).click();
    await page.getByRole("link", { name: "Wanjiku Kamau" }).click();
    await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/);
    employeeUrl = new URL(page.url()).pathname;

    await page.getByRole("button", { name: "Edit details" }).click();
    await dialog(page).getByLabel("KRA PIN").fill("A123456789Z");
    await dialog(page).getByLabel("Monthly salary in KES").fill("180000");
    await dialog(page).getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("sensitive-values")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("A123456789Z");

    await page.reload();
    await expect(page.locator("body")).not.toContainText("A123456789Z");
    await page.getByRole("button", { name: "Show details" }).click();
    await expect(page.getByTestId("sensitive-values")).toContainText("A123456789Z");
    await context.close();

    const id = employeeUrl.split("/").pop();
    for (const email of [MEMBER, FINANCE, SELLER, PM]) {
      const other = await session(browser, email);
      await other.page.goto(employeeUrl);
      await expect(other.page, email).toHaveURL(/\/forbidden/);
      await other.page.goto("/people");
      await expect(other.page, email).toHaveURL(/\/forbidden/);
      for (const url of [`/api/v1/employees/${id}`, `/api/v1/employees/${id}/sensitive`, "/api/v1/employees", "/api/v1/leave"]) {
        expect((await other.page.request.get(url)).status(), `${email} ${url}`).toBe(403);
      }
      const search = await (await other.page.request.get("/api/v1/search?q=Wanjiku")).json();
      expect(search.data, email).toEqual([]);
      await other.context.close();
    }
  });

  test("reading sensitive details is audited, without the values", async ({ page }) => {
    await login(page, ADMIN);
    const logs = await (await page.request.get("/api/v1/audit-logs?action=employee.sensitive_read")).json();
    expect(logs.data.length).toBeGreaterThan(0);
    const writes = await (await page.request.get("/api/v1/audit-logs?action=employee.sensitive_write")).json();
    expect(JSON.stringify(writes.data)).toContain("kraPin");
    expect(JSON.stringify(writes.data)).not.toContain("A123456789Z");
    expect(JSON.stringify(writes.data)).not.toContain("180000");
  });

  test("leave is requested and decided", async ({ page }) => {
    await login(page, HR);
    await page.goto(employeeUrl);
    await page.getByRole("button", { name: "Record leave" }).click();
    await dialog(page).getByLabel("Type").fill("Annual");
    await dialog(page).getByLabel("From").fill("2030-03-01");
    await dialog(page).getByLabel("To").fill("2030-03-05");
    await dialog(page).getByRole("button", { name: "Save request" }).click();
    await page.goto("/people/leave");
    const row = page.getByTestId("leave-Wanjiku Kamau");
    await row.getByRole("button", { name: "Approve" }).click();
    await dialog(page).getByRole("button", { name: "Approve" }).click();
    await expect(row).toContainText("Approved");
  });
});

test.describe.serial("documents", () => {
  let documentUrl = "";

  async function uploadFrom(page: Page, name: string, mimeType: string, buffer: Buffer, title?: string) {
    await page.getByRole("button", { name: "Upload document" }).click();
    await dialog(page).getByLabel("File").setInputFiles({ name, mimeType, buffer });
    if (title) await dialog(page).getByLabel("Title").fill(title);
    await dialog(page).getByRole("button", { name: "Upload" }).click();
  }

  test("a PDF uploads, becomes searchable, and results cite the page", async ({ page }) => {
    await login(page, MARKETER);
    await page.goto("/documents");
    await uploadFrom(page, "brand.pdf", "application/pdf", Buffer.from(makePdf(["Introduction to the brand", "Always use the teal logo on dark backgrounds"])), "Brand guide");
    await expect(page.getByTestId("document-Brand guide")).toBeVisible();

    await page.getByLabel("Search inside documents").fill("teal logo");
    await page.getByLabel("Search inside documents").press("Enter");
    const result = page.getByTestId("search-result").first();
    await expect(result).toContainText("Brand guide");
    await expect(result).toContainText("page 2");
    await expect(result.locator("mark").first()).toBeVisible();
    await expect(page.getByTestId("search-notice")).toContainText("OPENAI_API_KEY");
  });

  test("a Word file is searchable, and a disguised file is refused", async ({ page }) => {
    await login(page, MARKETER);
    await page.goto("/documents");
    await uploadFrom(page, "tone.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", Buffer.from(await makeDocx(["Write in a friendly tone of voice"])), "Tone guide");
    await expect(page.getByTestId("document-Tone guide")).toBeVisible();

    await uploadFrom(page, "invoice.pdf", "application/pdf", Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
    await expect(dialog(page).locator('p[role="alert"]')).toContainText("not a valid .pdf");
    await page.keyboard.press("Escape");

    await page.goto("/documents?q=friendly");
    await expect(page.getByTestId("search-result").first()).toContainText("section 1");
  });

  test("downloads are attachments, and a new version withdraws AI approval", async ({ browser }) => {
    const admin = await session(browser, ADMIN);
    await admin.page.goto("/documents");
    await admin.page.getByTestId("document-Brand guide").getByRole("link").click();
    await expect(admin.page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
    documentUrl = new URL(admin.page.url()).pathname;
    const id = documentUrl.split("/").pop();

    const download = await admin.page.request.get(`/api/v1/documents/${id}/download`);
    expect(download.status()).toBe(200);
    expect(download.headers()["content-disposition"]).toContain("attachment");
    expect(download.headers()["content-security-policy"]).toContain("sandbox");
    expect(download.headers()["x-content-type-options"]).toBe("nosniff");
    expect((await download.body()).subarray(0, 4).toString()).toBe("%PDF");

    const approval = admin.page.getByTestId("ai-approval");
    await approval.getByRole("button", { name: "Approve for AI" }).click();
    await expect(approval).toContainText("Approved");

    await admin.page.getByRole("button", { name: "Upload new version" }).click();
    await dialog(admin.page).getByLabel("File").setInputFiles({ name: "brand-v2.pdf", mimeType: "application/pdf", buffer: Buffer.from(makePdf(["Second edition"])) });
    await dialog(admin.page).getByRole("button", { name: "Upload" }).click();
    await expect(admin.page.getByTestId("version-2")).toContainText("Current");
    await expect(admin.page.getByTestId("version-1")).toBeVisible();
    await expect(approval).toContainText("Not approved");
    await admin.context.close();
  });

  test("restricted documents are hidden everywhere, and read-only roles cannot upload", async ({ browser }) => {
    const marketer = await session(browser, MARKETER);
    await marketer.page.goto("/documents");
    await marketer.page.getByRole("button", { name: "Upload document" }).click();
    await dialog(marketer.page).getByLabel("File").setInputFiles({ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("Confidential zebra strategy") });
    await dialog(marketer.page).getByLabel("Title").fill("Secret plan");
    await dialog(marketer.page).getByLabel("Only chosen roles").check();
    await dialog(marketer.page).getByLabel("MARKETING").check();
    await dialog(marketer.page).getByRole("button", { name: "Upload" }).click();
    await marketer.page.getByTestId("document-Secret plan").getByRole("link").click();
    await expect(marketer.page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
    const secretUrl = new URL(marketer.page.url()).pathname;
    await marketer.context.close();

    const member = await session(browser, MEMBER);
    await member.page.goto("/documents");
    await expect(member.page.getByRole("button", { name: "Upload document" })).toHaveCount(0);
    await expect(member.page.getByTestId("document-Secret plan")).toHaveCount(0);
    await expect(member.page.getByTestId("document-Brand guide")).toBeVisible();
    await member.page.goto("/documents?q=zebra");
    await expect(member.page.getByTestId("search-results")).toContainText("Nothing found");
    const secretId = secretUrl.split("/").pop();
    expect((await member.page.request.get(`/api/v1/documents/${secretId}`)).status()).toBe(404);
    expect((await member.page.request.get(`/api/v1/documents/${secretId}/download`)).status()).toBe(404);
    const search = await (await member.page.request.get("/api/v1/search?q=Secret")).json();
    expect(search.data).toEqual([]);
    const refused = await member.page.request.post("/api/v1/documents", { multipart: { file: { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("x") } }, headers: ORIGIN });
    expect(refused.status()).toBe(403);
    await member.page.goto(secretUrl);
    await expect(member.page.locator("body")).toContainText(/could not be found|404/i);
    await member.context.close();
  });

  test("an HR document stays with HR and cannot be approved for AI", async ({ browser }) => {
    const hr = await session(browser, HR);
    await hr.page.goto("/people");
    await hr.page.getByRole("link", { name: "Wanjiku Kamau" }).click();
    await hr.page.getByRole("button", { name: "Upload HR document" }).click();
    await dialog(hr.page).getByLabel("File").setInputFiles({ name: "contract.txt", mimeType: "text/plain", buffer: Buffer.from("Employment contract walrus clause") });
    await dialog(hr.page).getByLabel("Title").fill("Employment contract");
    await dialog(hr.page).getByRole("button", { name: "Upload" }).click();
    await hr.page.getByRole("link", { name: "Employment contract" }).click();
    await expect(hr.page.getByTestId("ai-approval")).toContainText("never be approved");
    await expect(hr.page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
    const id = new URL(hr.page.url()).pathname.split("/").pop();
    await hr.context.close();

    const admin = await session(browser, ADMIN);
    expect((await admin.page.request.post(`/api/v1/documents/${id}/ai-approval`, { data: { approved: true }, headers: ORIGIN })).status()).toBe(409);
    await admin.context.close();

    const pm = await session(browser, PM);
    expect((await pm.page.request.get(`/api/v1/documents/${id}`)).status()).toBe(404);
    await pm.page.goto("/documents?q=walrus");
    await expect(pm.page.getByTestId("search-results")).toContainText("Nothing found");
    await pm.context.close();
  });
});

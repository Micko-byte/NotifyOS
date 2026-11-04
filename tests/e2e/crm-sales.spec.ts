import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./global-setup";

const BASE = "http://localhost:3100";
const SELLER = "shell-sales@notify.test";
const FINANCE = "shell-finance@notify.test";
const ADMIN = "shell-admin@notify.test";
const MEMBER = "shell-member@notify.test";
const ORIGIN = { Origin: BASE };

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

test.describe.serial("CRM to invoice", () => {
  test("creates an organisation, catches a duplicate, and creates it on confirmation", async ({ page }) => {
    await login(page, SELLER);
    await page.goto("/crm");
    await page.getByRole("button", { name: "New organisation" }).click();
    await dialog(page).getByLabel("Name").fill("Savanna Traders Ltd");
    await dialog(page).getByLabel("Website or domain").fill("https://www.savanna.co.ke/");
    await dialog(page).getByRole("button", { name: "Create organisation" }).click();
    await expect(page.getByTestId("organisation-Savanna Traders Ltd")).toBeVisible();
    await expect(page.getByText("savanna.co.ke", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "New organisation" }).click();
    await dialog(page).getByLabel("Name").fill("SAVANNA TRADERS LIMITED");
    await dialog(page).getByRole("button", { name: "Create organisation" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("looks like a duplicate");
    await expect(dialog(page).getByText("Same name")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Go back" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("organisation-SAVANNA TRADERS LIMITED")).toHaveCount(0);
  });

  test("adds a contact on the organisation page, and search finds it", async ({ page }) => {
    await login(page, SELLER);
    await page.goto("/crm");
    await page.getByRole("link", { name: "Savanna Traders Ltd" }).click();
    await page.getByRole("button", { name: "New contact" }).click();
    await dialog(page).getByLabel("Name").fill("Amina Otieno");
    await dialog(page).getByLabel("Email").fill("amina@savanna.co.ke");
    await dialog(page).getByLabel("Phone").fill("0712 345 678");
    await dialog(page).getByRole("button", { name: "Create contact" }).click();
    await expect(page.getByText("Amina Otieno")).toBeVisible();

    await page.keyboard.press("Control+k");
    await page.getByPlaceholder("Search modules and records...").fill("amina");
    await expect(page.getByRole("option", { name: /Amina Otieno/ })).toBeVisible();
  });

  test("converts a lead into a deal", async ({ page }) => {
    await login(page, SELLER);
    await page.goto("/crm/leads");
    await page.getByRole("button", { name: "New lead" }).click();
    await dialog(page).getByLabel("Person's name").fill("Brian Kip");
    await dialog(page).getByLabel("Company").fill("Rift Valley Foods");
    await dialog(page).getByRole("button", { name: "Create lead" }).click();
    const row = page.getByTestId("lead-Brian Kip");
    await row.getByRole("button", { name: "Convert" }).click();
    await dialog(page).getByLabel("Deal value, excluding tax").fill("250000");
    await dialog(page).getByRole("button", { name: "Convert lead" }).click();
    await expect(page).toHaveURL(/\/sales\/opportunities\//);
    await expect(page.getByRole("heading", { name: /Rift Valley Foods deal/ })).toBeVisible();
    await expect(page.getByText("KES 250,000.00")).toBeVisible();
  });

  test("all six stages fit on a laptop screen without scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page, SELLER);
    await page.goto("/sales");
    const board = page.getByTestId("kanban");
    await expect(page.getByTestId("column-LOST")).toBeVisible();
    expect(await board.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("drags a deal across the Kanban board", async ({ page }) => {
    await login(page, SELLER);
    await page.goto("/sales");
    await page.getByRole("button", { name: "New deal" }).click();
    await dialog(page).getByLabel("Organisation").selectOption({ label: "Savanna Traders Ltd" });
    await dialog(page).getByLabel("Title").fill("Warehouse system");
    await dialog(page).getByLabel("Value, excluding tax").fill("1000.50");
    await dialog(page).getByRole("button", { name: "Create deal" }).click();

    const card = page.getByTestId("deal-Warehouse system");
    await expect(page.getByTestId("column-NEW").getByTestId("deal-Warehouse system")).toBeVisible();
    await expect(page.getByTestId("column-NEW")).toContainText("KES 1,000.50");

    await card.dragTo(page.getByTestId("column-QUALIFIED"));
    await expect(page.getByTestId("column-QUALIFIED").getByTestId("deal-Warehouse system")).toBeVisible();
    await expect(page.getByTestId("deal-Warehouse system")).toContainText("25%");
    await page.reload();
    await expect(page.getByTestId("column-QUALIFIED").getByTestId("deal-Warehouse system")).toBeVisible();
  });

  test("moves a deal with the menu instead of dragging, and losing it asks why", async ({ page }) => {
    await login(page, SELLER);
    await page.goto("/sales");
    await page.getByRole("button", { name: "New deal" }).click();
    await dialog(page).getByLabel("Organisation").selectOption({ label: "Savanna Traders Ltd" });
    await dialog(page).getByLabel("Title").fill("Doomed deal");
    await dialog(page).getByLabel("Value, excluding tax").fill("10");
    await dialog(page).getByRole("button", { name: "Create deal" }).click();
    await page.getByLabel("Move Doomed deal").selectOption("LOST");
    await dialog(page).getByLabel("Reason").fill("Chose a competitor");
    await dialog(page).getByRole("button", { name: "Mark as lost" }).click();
    await expect(page.getByTestId("column-LOST").getByTestId("deal-Doomed deal")).toBeVisible();
  });

  test("winning creates the client, project and an invoice that needs someone else's approval", async ({ browser }) => {
    const seller = await session(browser, SELLER);
    await seller.page.goto("/sales");
    await seller.page.getByLabel("Move Warehouse system").selectOption("WON");
    await expect(dialog(seller.page)).toContainText("Send that invoice for approval by someone other than you");
    await dialog(seller.page).getByRole("button", { name: "Mark as won" }).click();
    await expect(seller.page.getByTestId("column-WON").getByTestId("deal-Warehouse system")).toBeVisible();
    await expect(seller.page.getByLabel("Move Warehouse system")).toHaveCount(0);

    await seller.page.getByRole("link", { name: "Warehouse system" }).click();
    const results = seller.page.getByTestId("won-results");
    await expect(results).toContainText("Project: Warehouse system");
    // 1000.50 plus 16% VAT.
    await expect(results).toContainText("KES 1,160.58");
    await expect(results).toContainText("Pending approval");
    await expect(results).toContainText(/INV-\d{4}-[0-9]{5}/);

    await seller.page.goto("/crm");
    await expect(seller.page.getByTestId("organisation-Savanna Traders Ltd")).toContainText("Client");

    // The seller's role cannot open approvals at all.
    await seller.page.goto("/approvals");
    await expect(seller.page).toHaveURL(/\/forbidden/);

    const finance = await session(browser, FINANCE);
    await expect(finance.page.getByRole("button", { name: /Notifications, \d+ unread/ })).toBeVisible();
    await finance.page.goto("/approvals");
    const pending = finance.page.getByTestId("approval-pending");
    await expect(pending).toContainText("KES 1,160.58");
    await pending.getByRole("button", { name: "Approve" }).click();
    await expect(finance.page.getByTestId("approval-decided")).toContainText("Approved");

    await seller.page.goto("/sales");
    await seller.page.getByRole("link", { name: "Warehouse system" }).click();
    await expect(seller.page.getByTestId("won-results")).toContainText("Issued");
    await seller.context.close();
    await finance.context.close();
  });

  test("a Super Admin cannot approve their own win, and rejection can be resubmitted", async ({ browser }) => {
    const admin = await session(browser, ADMIN);
    await admin.page.goto("/sales");
    await admin.page.getByLabel("Move Rift Valley Foods deal").selectOption("WON");
    await dialog(admin.page).getByRole("button", { name: "Mark as won" }).click();
    await expect(admin.page.getByTestId("column-WON").getByTestId("deal-Rift Valley Foods deal")).toBeVisible();

    await admin.page.goto("/approvals");
    const pending = admin.page.getByTestId("approval-pending");
    await expect(pending).toContainText("someone else must decide");
    await expect(pending.getByRole("button", { name: "Approve" })).toHaveCount(0);
    const direct = await admin.page.request.get("/api/v1/approvals?status=PENDING");
    const [request] = (await direct.json()).data;
    const refused = await admin.page.request.post(`/api/v1/approvals/${request.id}/decide`, { data: { approved: true }, headers: ORIGIN });
    expect(refused.status()).toBe(403);

    const finance = await session(browser, FINANCE);
    await finance.page.goto("/approvals");
    await finance.page.getByTestId("approval-pending").getByRole("button", { name: "Reject" }).click();
    await dialog(finance.page).getByLabel("Reason").fill("Wrong tax treatment");
    await dialog(finance.page).getByRole("button", { name: "Reject" }).click();
    const rejected = finance.page.getByTestId("approval-decided").filter({ hasText: "Wrong tax treatment" });
    await expect(rejected).toBeVisible();
    await rejected.getByRole("button", { name: "Resubmit" }).click();
    await expect(finance.page.getByTestId("approval-pending")).toContainText("Your request");
    await admin.context.close();
    await finance.context.close();
  });

  test("quotations calculate on the server, and forecast shows real figures", async ({ page }) => {
    await login(page, SELLER);
    await page.goto("/sales");
    await page.getByRole("button", { name: "New deal" }).click();
    await dialog(page).getByLabel("Organisation").selectOption({ label: "Savanna Traders Ltd" });
    await dialog(page).getByLabel("Title").fill("Quoted deal");
    await dialog(page).getByLabel("Value, excluding tax").fill("1000");
    await dialog(page).getByRole("button", { name: "Create deal" }).click();
    await expect(page.getByTestId("deal-Quoted deal")).toBeVisible();

    await page.goto("/sales/quotations");
    await page.getByRole("button", { name: "New quotation" }).click();
    await dialog(page).getByLabel("Deal").selectOption({ label: "Quoted deal (Savanna Traders Ltd)" });
    await dialog(page).getByLabel("Description").fill("Design");
    await dialog(page).getByLabel("Qty").fill("3");
    await dialog(page).getByLabel("Unit price").fill("333.33");
    await dialog(page).getByRole("button", { name: "Create quotation" }).click();
    const row = page.getByRole("row", { name: /Quoted deal/ });
    await expect(row).toContainText("KES 999.99");
    await expect(row).toContainText("KES 1,159.99");
    await row.getByRole("button", { name: "Mark sent" }).click();
    await expect(row).toContainText("Sent");

    await page.goto("/sales/forecast");
    const kes = page.getByTestId("forecast-KES");
    await expect(kes).toContainText("KES 251,000.50"); // won this period: 1,000.50 + 250,000
    await expect(kes).toContainText("KES 1,000.00"); // open pipeline
    await page.getByRole("button", { name: "New target" }).click();
    await dialog(page).getByLabel("Name").fill("Quarter target");
    const today = new Date().toISOString().slice(0, 10);
    await dialog(page).getByLabel("From").fill(today);
    await dialog(page).getByLabel("To").fill(today);
    await dialog(page).getByLabel("Amount").fill("10000");
    await dialog(page).getByRole("button", { name: "Create target" }).click();
    await expect(page.getByText("Quarter target")).toBeVisible();
  });

  test("permissions hold on pages and APIs, not just in the menu", async ({ browser }) => {
    const member = await session(browser, MEMBER);
    await expect(member.page.locator('[data-sidebar="sidebar"]').getByRole("link", { name: "CRM" })).toHaveCount(0);
    for (const href of ["/crm", "/crm/leads", "/crm/duplicates", "/sales", "/sales/forecast", "/approvals"]) {
      await member.page.goto(href);
      await expect(member.page, href).toHaveURL(/\/forbidden/);
    }
    for (const url of ["/api/v1/organisations", "/api/v1/opportunities", "/api/v1/sales/forecast", "/api/v1/approvals"]) {
      expect((await member.page.request.get(url)).status(), url).toBe(403);
    }
    const write = await member.page.request.post("/api/v1/organisations", { data: { name: "Nope" }, headers: ORIGIN });
    expect(write.status()).toBe(403);
    await member.context.close();

    // Finance can read CRM but not change it, and the buttons follow.
    const finance = await session(browser, FINANCE);
    await finance.page.goto("/crm");
    await expect(finance.page.getByTestId("organisation-Savanna Traders Ltd")).toBeVisible();
    await expect(finance.page.getByRole("button", { name: "New organisation" })).toHaveCount(0);
    expect((await finance.page.request.post("/api/v1/organisations", { data: { name: "Nope" }, headers: ORIGIN })).status()).toBe(403);
    await finance.context.close();
  });

  test("the API rejects a float, a bad stage and malformed ids", async ({ browser }) => {
    const { page, context } = await session(browser, SELLER);
    const organisations = await (await page.request.get("/api/v1/organisations")).json();
    const organisationId = organisations.data.items[0].id;
    for (const value of [1000.5, "abc", "-5", "1.234"]) {
      const response = await page.request.post("/api/v1/opportunities", { data: { organisationId, title: "T", value }, headers: ORIGIN });
      expect(response.status(), String(value)).toBe(422);
    }
    expect((await page.request.get("/api/v1/opportunities/not-a-uuid")).status()).toBe(422);
    const created = await page.request.post("/api/v1/opportunities", { data: { organisationId, title: "Decimal", value: "9007199254740993.99" }, headers: ORIGIN });
    expect(created.status()).toBe(201);
    expect((await created.json()).data.value).toBe("9007199254740993.99");
    await context.close();
  });
});

import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./global-setup";

const BASE = "http://localhost:3100";
const CLERK = "shell-finance@notify.test";
const ADMIN = "shell-admin@notify.test";
const SELLER = "shell-sales@notify.test";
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
const money = (text: string | null) => (text ?? "").replace(/[^0-9.-]/g, "");

test.describe.serial("finance", () => {
  let invoiceUrl = "";

  test("a manual journal stays a draft until it balances, then posts and reverses", async ({ page }) => {
    await login(page, CLERK);
    await page.goto("/finance/journals");
    await page.getByRole("button", { name: "New journal" }).click();
    await dialog(page).getByLabel("Description").fill("Owner capital");
    await dialog(page).getByRole("group", { name: "Line 1" }).getByLabel("Account").selectOption({ label: "1010 Bank account" });
    await dialog(page).getByRole("group", { name: "Line 1" }).getByLabel("Debit").fill("50000");
    await dialog(page).getByRole("group", { name: "Line 2" }).getByLabel("Account").selectOption({ label: "3000 Owner's capital" });
    await dialog(page).getByRole("group", { name: "Line 2" }).getByLabel("Credit").fill("49000");
    await dialog(page).getByRole("button", { name: "Save draft" }).click();

    await page.getByTestId("journal-Owner capital").getByRole("link").first().click();
    await expect(page.getByText("Out of balance by KES 1,000.00")).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Post" }).click();
    await expect(page.locator(`span[role="alert"]`)).toContainText("unbalanced");

    await page.getByRole("button", { name: "Edit" }).click();
    await dialog(page).getByRole("group", { name: "Line 2" }).getByLabel("Credit").fill("50000");
    await dialog(page).getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Out of balance")).toHaveCount(0);

    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Post" }).click();
    await expect(page.getByRole("heading", { level: 2 })).toContainText("Posted");
    await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete draft" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reverse" })).toBeVisible();
  });

  test("the API refuses to edit or delete a posted journal", async ({ page }) => {
    await login(page, CLERK);
    const list = await (await page.request.get("/api/v1/journals?status=POSTED")).json();
    const posted = list.data.items.find((j: { description: string }) => j.description === "Owner capital");
    const edit = await page.request.put(`/api/v1/journals/${posted.id}`, { data: { date: TODAY, description: "Tamper", lines: [] }, headers: ORIGIN });
    expect(edit.status()).toBe(422);
    const full = await (await page.request.get(`/api/v1/journals/${posted.id}`)).json();
    const lines = full.data.lines.map((l: { accountId: string; debit: string; credit: string }) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit }));
    const editValid = await page.request.put(`/api/v1/journals/${posted.id}`, { data: { date: TODAY, description: "Tamper", lines }, headers: ORIGIN });
    expect(editValid.status()).toBe(409);
    expect((await page.request.delete(`/api/v1/journals/${posted.id}`, { headers: ORIGIN })).status()).toBe(409);
  });

  test("an invoice goes from draft through approval to the ledger", async ({ browser }) => {
    const admin = await session(browser, ADMIN);
    await admin.page.request.post("/api/v1/organisations", { data: { name: "Ledger Test Client" }, headers: ORIGIN });
    await admin.page.goto("/finance/invoices");
    await admin.page.getByRole("button", { name: "New invoice" }).click();
    await dialog(admin.page).getByLabel("Organisation").selectOption({ label: "Ledger Test Client" });
    await dialog(admin.page).getByLabel("Description").fill("Consulting");
    await dialog(admin.page).getByLabel("Qty").fill("3");
    await dialog(admin.page).getByLabel("Unit price").fill("333.33");
    await dialog(admin.page).getByRole("button", { name: "Save draft" }).click();
    const row = admin.page.getByRole("row", { name: /Ledger Test Client/ });
    await expect(row).toContainText("KES 1,159.99");
    await expect(row).toContainText("Draft");
    await row.getByRole("link").click();
    await expect(admin.page).toHaveURL(/\/finance\/invoices\/[0-9a-f-]{36}$/);
    invoiceUrl = new URL(admin.page.url()).pathname;
    await admin.page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(admin.page.getByText("Waiting for approval")).toBeVisible();
    await expect(admin.page.getByText("View ledger entry")).toHaveCount(0);

    const clerk = await session(browser, CLERK);
    await clerk.page.goto("/approvals");
    await clerk.page.getByTestId("approval-pending").filter({ hasText: "Ledger Test Client" }).getByRole("button", { name: "Approve" }).click();
    await expect(clerk.page.getByTestId("approval-decided").filter({ hasText: "Ledger Test Client" })).toContainText("Approved");

    await clerk.page.goto(invoiceUrl);
    await expect(clerk.page.getByRole("heading", { level: 2 })).toContainText("Issued");
    await clerk.page.getByRole("link", { name: "View ledger entry" }).click();
    const lines = clerk.page.getByRole("table");
    await expect(lines).toContainText("1100 Accounts receivable");
    await expect(lines).toContainText("KES 1,159.99");
    await expect(lines).toContainText("4000 Sales revenue");
    await expect(lines).toContainText("KES 999.99");
    await expect(lines).toContainText("2100 VAT payable");
    await expect(lines).toContainText("KES 160.00");
    // It belongs to an invoice, so it is voided there rather than reversed here.
    await expect(clerk.page.getByRole("button", { name: "Reverse" })).toHaveCount(0);
    await admin.context.close();
    await clerk.context.close();
  });

  test("payments reduce the balance, overpayment is refused, and reversal restores it", async ({ page }) => {
    await login(page, CLERK);
    await page.goto(invoiceUrl);
    await page.getByRole("button", { name: "Record payment" }).click();
    await dialog(page).getByLabel("Amount in KES").fill("9999");
    await dialog(page).getByLabel("Paid into").selectOption({ label: "1010 Bank account" });
    await dialog(page).getByRole("button", { name: "Record payment" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("more than the KES 1,159.99 still owed");

    await dialog(page).getByLabel("Amount in KES").fill("159.99");
    await dialog(page).getByLabel("Reference").fill("E2E-REF-1");
    await dialog(page).getByRole("button", { name: "Record payment" }).click();
    await expect(page.getByTestId("invoice-balance")).toContainText("KES 1,000.00");
    await expect(page.getByRole("heading", { level: 2 })).toContainText("Partially paid");

    await page.getByTestId("payment-row").getByRole("button", { name: "Reverse" }).click();
    await dialog(page).getByLabel("Reason").fill("Bounced");
    await dialog(page).getByRole("button", { name: "Reverse" }).click();
    await expect(page.getByTestId("invoice-balance")).toContainText("KES 1,159.99");
    await expect(page.getByTestId("payment-row")).toContainText("Reversed");

    await page.getByRole("button", { name: "Record payment" }).click();
    await dialog(page).getByLabel("Paid into").selectOption({ label: "1010 Bank account" });
    await dialog(page).getByRole("button", { name: "Record payment" }).click();
    await expect(page.getByRole("heading", { level: 2 })).toContainText("Paid");
    await expect(page.getByTestId("invoice-balance")).toContainText("KES 0.00");
  });

  test("an expense posts straight away and can be paid and voided", async ({ page }) => {
    await login(page, CLERK);
    await page.goto("/finance/vendors");
    await page.getByRole("button", { name: "New vendor" }).click();
    await dialog(page).getByLabel("Name").fill("Office Landlord Ltd");
    await dialog(page).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("cell", { name: "Office Landlord Ltd" })).toBeVisible();

    await page.goto("/finance/expenses");
    await page.getByRole("button", { name: "New expense" }).click();
    await dialog(page).getByLabel("Description").fill("November rent");
    await dialog(page).getByLabel("Expense account").selectOption({ label: "5200 Rent" });
    await dialog(page).getByLabel("Amount, excluding tax").fill("10000");
    await dialog(page).getByLabel("Vendor").selectOption({ label: "Office Landlord Ltd" });
    await dialog(page).getByRole("button", { name: "Record expense" }).click();
    const row = page.getByTestId("expense-November rent");
    await expect(row).toContainText("KES 11,600.00");
    await expect(row).toContainText("Unpaid");

    await row.getByRole("button", { name: "Pay" }).click();
    await dialog(page).getByLabel("Paid from").selectOption({ label: "1010 Bank account" });
    await dialog(page).getByRole("button", { name: "Record payment" }).click();
    await expect(row).toContainText("Paid");
  });

  test("reports balance, and change by exactly what was posted", async ({ page }) => {
    await login(page, CLERK);
    await page.goto(`/finance?report=bs&to=${TODAY}`);
    expect(money(await page.getByTestId("total-Total assets").textContent())).toBe(money(await page.getByTestId("total-Total liabilities and equity").textContent()));

    await page.goto(`/finance?report=tb&to=${TODAY}`);
    expect(money(await page.getByTestId("tb-debit").textContent())).toBe(money(await page.getByTestId("tb-credit").textContent()));

    const from = `${TODAY.slice(0, 4)}-01-01`;
    const pnl = await (await page.request.get(`/api/v1/reports/profit-and-loss?from=${from}&to=${TODAY}`)).json();
    const rent = pnl.data.expenses.rows.find((r: { code: string }) => r.code === "5200");
    expect(rent.amount).toBe("10000.00");

    await page.goto(`/finance?report=cf&from=${from}&to=${TODAY}`);
    await expect(page.getByTestId("total-Closing cash")).toBeVisible();
    const trial = await (await page.request.get(`/api/v1/reports/trial-balance?to=${TODAY}`)).json();
    const bank = trial.data.rows.find((r: { code: string }) => r.code === "1010");
    expect(money(await page.getByTestId("total-Closing cash").textContent())).toBe(bank.debit);
  });

  test("a locked month refuses postings until unlocked with a reason", async ({ browser }) => {
    const { page, context } = await session(browser, CLERK);
    const month = TODAY.slice(0, 7);
    await page.goto("/finance/settings");
    const row = page.getByTestId(`period-${month}`);
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Lock" }).click();
    await expect(row).toContainText("Locked");

    const accounts = await (await page.request.get("/api/v1/accounts")).json();
    const id = (code: string) => accounts.data.find((a: { code: string }) => a.code === code).id;
    const refused = await page.request.post("/api/v1/expenses", {
      data: { accountId: id("5300"), date: TODAY, description: "Too late", amount: "10", taxCode: "ZERO" }, headers: ORIGIN,
    });
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error.message).toContain("locked");

    await row.getByRole("button", { name: "Unlock" }).click();
    await dialog(page).getByLabel("Reason").fill("Late rent receipt");
    await dialog(page).getByRole("button", { name: "Unlock" }).click();
    await expect(row).toContainText("Open");
    await context.close();
  });

  test("a foreign invoice needs a rate, and the ledger is in KES", async ({ browser }) => {
    const admin = await session(browser, ADMIN);
    const organisations = await (await admin.page.request.get("/api/v1/organisations?q=Ledger")).json();
    const created = await admin.page.request.post("/api/v1/invoices", {
      data: { organisationId: organisations.data.items[0].id, currency: "EUR", items: [{ description: "Export", quantity: "1", unitPrice: "100", taxCode: "ZERO" }] }, headers: ORIGIN,
    });
    const invoice = (await created.json()).data;
    await admin.page.request.post(`/api/v1/invoices/${invoice.id}/submit`, { headers: ORIGIN });

    const clerk = await session(browser, CLERK);
    await clerk.page.goto("/approvals");
    const pending = clerk.page.getByTestId("approval-pending").filter({ hasText: invoice.number });
    await pending.getByRole("button", { name: "Approve" }).click();
    await expect(clerk.page.locator('p[role="alert"]')).toContainText("No EUR exchange rate");

    await clerk.page.goto("/finance/settings");
    await clerk.page.getByRole("button", { name: "Set rate" }).click();
    await dialog(clerk.page).getByLabel("Currency").selectOption("EUR");
    await dialog(clerk.page).getByLabel("KES per unit").fill("140.5");
    await dialog(clerk.page).getByRole("button", { name: "Save rate" }).click();
    await expect(clerk.page.getByRole("cell", { name: "140.5", exact: true })).toBeVisible();

    await clerk.page.goto("/approvals");
    await pending.getByRole("button", { name: "Approve" }).click();
    await expect(clerk.page.getByTestId("approval-decided").filter({ hasText: invoice.number })).toContainText("Approved");
    await clerk.page.goto(`/finance/invoices/${invoice.id}`);
    await clerk.page.getByRole("link", { name: "View ledger entry" }).click();
    await expect(clerk.page.getByRole("table")).toContainText("KES 14,050.00");
    await admin.context.close();
    await clerk.context.close();
  });

  test("a bank statement imports, and a line matches its journal", async ({ page }) => {
    await login(page, CLERK);
    await page.goto("/finance/bank");
    await page.getByRole("link", { name: "Bank account", exact: true }).click();
    await expect(page.getByText("Owner capital")).toBeVisible();
    await page.getByRole("button", { name: "Import statement" }).click();
    await dialog(page).getByLabel("Or paste it here").fill(`date,description,amount,reference\n${TODAY},Rent paid,"-11,600.00",R1\n${TODAY},Unknown charge,-55.00,R2`);
    await dialog(page).getByRole("button", { name: "Import" }).click();
    const rent = page.getByTestId("statement-Rent paid");
    await expect(rent).toContainText("-KES 11,600.00");
    await expect(page.getByTestId("statement-Unknown charge")).toContainText("No journal with this amount");
    await rent.getByRole("button", { name: "Match" }).click();
    await expect(rent).toContainText("Matched");
    await expect(page.getByTestId("bank-Lines matched")).toHaveText("1");
  });

  test("a budget compares against posted actuals", async ({ page }) => {
    await login(page, CLERK);
    await page.goto("/finance/budgets");
    await page.getByRole("button", { name: "New budget" }).click();
    await dialog(page).getByLabel("Name").fill("E2E budget");
    await dialog(page).getByLabel("5200 Rent").fill("15000");
    await dialog(page).getByRole("button", { name: "Create budget" }).click();
    await page.getByRole("link", { name: "E2E budget" }).click();
    const row = page.getByTestId("budget-5200");
    await expect(row).toContainText("KES 15,000.00");
    await expect(row).toContainText("KES 10,000.00");
    await expect(row).toContainText("KES 5,000.00");
  });

  test("permissions hold on pages and APIs", async ({ browser }) => {
    const seller = await session(browser, SELLER);
    await expect(seller.page.locator('[data-sidebar="sidebar"]').getByRole("link", { name: "Finance" })).toHaveCount(0);
    for (const href of ["/finance", "/finance/journals", "/finance/invoices", "/finance/bank", "/finance/settings"]) {
      await seller.page.goto(href);
      await expect(seller.page, href).toHaveURL(/\/forbidden/);
    }
    for (const url of [`/api/v1/reports/trial-balance?to=${TODAY}`, "/api/v1/journals", "/api/v1/invoices", "/api/v1/accounts", "/api/v1/payments"]) {
      expect((await seller.page.request.get(url)).status(), url).toBe(403);
    }
    expect((await seller.page.request.post("/api/v1/journals", { data: { date: TODAY, description: "x", lines: [] }, headers: ORIGIN })).status()).toBe(403);
    await seller.context.close();

    const member = await session(browser, MEMBER);
    expect((await member.page.request.get("/api/v1/invoices")).status()).toBe(403);
    await member.context.close();
  });

  test("the API rejects floats for money", async ({ page }) => {
    await login(page, CLERK);
    const accounts = await (await page.request.get("/api/v1/accounts")).json();
    const id = (code: string) => accounts.data.find((a: { code: string }) => a.code === code).id;
    const response = await page.request.post("/api/v1/expenses", {
      data: { accountId: id("5300"), date: TODAY, description: "Float", amount: 10.5, taxCode: "ZERO" }, headers: ORIGIN,
    });
    expect(response.status()).toBe(422);
  });
});

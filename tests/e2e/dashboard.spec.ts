import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./global-setup";

const FINANCE = "shell-finance@notify.test";
const PM = "shell-pm@notify.test";
const MEMBER = "shell-member@notify.test";
const TODAY = new Date().toISOString().slice(0, 10);
const YEAR_START = `${TODAY.slice(0, 4)}-01-01`;

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
}

const money = (text: string | null) => (text ?? "").replace(/[^0-9.-]/g, "");

test("every headline figure on the screen equals the finance reports", async ({ page }) => {
  await login(page, FINANCE);
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const id = (code: string) => accounts.data.find((a: { code: string }) => a.code === code).id;
  const origin = { Origin: "http://localhost:3100" };
  // Real postings through the API, so this holds even when this spec runs alone.
  const draft = await page.request.post("/api/v1/journals", { headers: origin, data: { date: TODAY, description: "Dashboard sale", lines: [{ accountId: id("1010"), debit: "4321.10", credit: "0" }, { accountId: id("4000"), debit: "0", credit: "4321.10" }] } });
  await page.request.post(`/api/v1/journals/${(await draft.json()).data.id}/post`, { headers: origin });

  await page.goto("/dashboard?period=year");
  const pnl = (await (await page.request.get(`/api/v1/reports/profit-and-loss?from=${YEAR_START}&to=${TODAY}`)).json()).data;
  const tb = (await (await page.request.get(`/api/v1/reports/trial-balance?to=${TODAY}`)).json()).data;
  const net = (code: string) => { const row = tb.rows.find((r: { code: string }) => r.code === code); return row ? Number(row.debit) - Number(row.credit) : 0; };
  expect(money(await page.getByTestId("stat-revenue").textContent())).toBe(pnl.revenue.total);
  expect(money(await page.getByTestId("stat-expenses").textContent())).toBe(pnl.expenses.total);
  expect(money(await page.getByTestId("stat-net").textContent())).toBe(pnl.netProfit);
  expect(Number(money(await page.getByTestId("stat-cash").textContent()))).toBeCloseTo(net("1000") + net("1010"), 2);
  expect(Number(money(await page.getByTestId("stat-receivables").textContent()))).toBeCloseTo(net("1100"), 2);
  expect(Number(money(await page.getByTestId("stat-payables").textContent()))).toBeCloseTo(-net("2000"), 2);
  await expect(page.getByText("From posted journals only")).toBeVisible();
});

test("charts draw real marks, and the figures are also available as a table", async ({ page }) => {
  await login(page, FINANCE);
  await page.goto("/dashboard");
  for (const chart of ["chart-revenue-expenses", "chart-cash", "chart-ageing"]) {
    await expect(page.getByTestId(chart).locator("svg.recharts-surface").first()).toBeVisible();
  }
  await expect(page.getByTestId("chart-revenue-expenses").locator(".recharts-bar-rectangle").first()).toBeVisible();
  await expect(page.getByTestId("chart-cash").locator(".recharts-line-curve")).toBeVisible();

  const chart = page.getByTestId("chart-revenue-expenses");
  await chart.getByText("Show these figures as a table").click();
  const rows = chart.locator("tbody tr");
  await expect(rows).toHaveCount(12);
  await expect(rows.last()).toContainText("KES");
  await chart.locator("svg.recharts-surface").first().hover();
  await expect(chart.locator(".recharts-tooltip-wrapper")).toContainText("Revenue");
});

test("the period buttons change the range", async ({ page }) => {
  await login(page, FINANCE);
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "This month" }).click();
  await expect(page).toHaveURL(/period=month/);
  await expect(page.getByText(`${TODAY.slice(0, 8)}01 to ${TODAY}`)).toBeVisible();
  await expect(page.getByTestId("stat-revenue").locator("..")).toContainText("last month");
});

test("roles without Finance receive no financial figures at all", async ({ page }) => {
  await login(page, PM);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Executive Dashboard" })).toBeVisible();
  await expect(page.getByTestId("stat-projects")).toBeVisible();
  await expect(page.getByTestId("stat-revenue")).toHaveCount(0);
  await expect(page.getByTestId("chart-cash")).toHaveCount(0);
  const html = await (await page.request.get("/dashboard")).text();
  expect(html).not.toContain("closingCash");
  const api = await (await page.request.get("/api/v1/dashboard")).json();
  expect(api.data.finance).toBeNull();
  expect(api.data.sales).toBeNull();
});

test("a role without dashboard access is refused on the page and the API", async ({ page }) => {
  await login(page, MEMBER);
  await expect(page.locator('[data-sidebar="sidebar"]').getByRole("link", { name: "Executive Dashboard" })).toHaveCount(0);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/forbidden/);
  expect((await page.request.get("/api/v1/dashboard")).status()).toBe(403);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("nothing scrolls sideways", async ({ page }) => {
    await login(page, FINANCE);
    await page.goto("/dashboard");
    await expect(page.getByTestId("chart-cash").locator("svg.recharts-surface").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

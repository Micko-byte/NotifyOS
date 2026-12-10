import { expect, test, type Page } from "@playwright/test";
import { NAV_ITEMS } from "../../src/lib/navigation";
import { E2E_PASSWORD } from "./global-setup";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
}

const sidebar = (page: Page) => page.locator('[data-sidebar="sidebar"]');

test("Super Admin sees every module, and each page opens", async ({ page }) => {
  test.setTimeout(300000);
  await login(page, "shell-admin@notify.test");
  for (const item of NAV_ITEMS) {
    await expect(sidebar(page).getByRole("link", { name: item.label, exact: true })).toBeVisible();
    const response = await page.goto(item.href);
    expect(response?.status(), item.href).toBe(200);
    if (item.key !== "home") await expect(page.getByRole("heading", { level: 1, name: item.label })).toBeVisible();
    if (!item.built) await expect(page.getByText("Not built yet")).toBeVisible();
  }
});

test("the sidebar only shows what the role allows, and hidden pages stay blocked", async ({ page }) => {
  await login(page, "shell-member@notify.test");
  const expected = ["Home", "Projects", "Documents", "Tasks & Calendar"];
  const labels = (await sidebar(page).getByRole("link").allInnerTexts()).map((text) => text.split("\n")[0].trim());
  expect(labels.slice(1)).toEqual(expected); // the first link is the logo

  for (const href of ["/people", "/finance", "/crm", "/admin/users", "/admin/audit", "/admin/integrations", "/admin/components", "/admin/settings", "/dashboard"]) {
    await page.goto(href);
    await expect(page, href).toHaveURL(/\/forbidden/);
  }
});

test("HR is the only non-admin role that reaches People", async ({ page }) => {
  await login(page, "shell-hr@notify.test");
  await sidebar(page).getByRole("link", { name: "People" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await page.goto("/finance");
  await expect(page).toHaveURL(/\/forbidden/);
});

test("the sidebar collapses to icons and remembers it", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  // A click before the page has hydrated does nothing, so retry until it takes effect.
  await expect(async () => {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await expect(page.locator('[data-slot="sidebar"][data-state="collapsed"]')).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60000 });
  await page.reload();
  await expect(page.locator('[data-slot="sidebar"][data-state="collapsed"]')).toBeVisible();
  await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await expect(page.locator('[data-slot="sidebar"][data-state="expanded"]')).toBeVisible();
});

test("global search finds real records for admins and respects permissions", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  // In dev the page can show before its script has loaded, and a key pressed then goes nowhere.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder("Search modules and records...")).toBeVisible({ timeout: 3000 });
  }).toPass();
  await page.getByPlaceholder("Search modules and records...").fill("shell-hr");
  await expect(page.getByRole("option", { name: /shell-hr@notify\.test/ })).toBeVisible();
  await page.getByRole("option", { name: /shell-hr@notify\.test/ }).click();
  await expect(page).toHaveURL(/\/admin\/users/);

  const context = await page.context().browser()!.newContext({ baseURL: "http://localhost:3100" });
  const memberPage = await context.newPage();
  await login(memberPage, "shell-member@notify.test");
  const denied = await memberPage.request.get("/api/v1/search?q=shell-hr");
  expect((await denied.json()).data).toEqual([]);
  await memberPage.getByRole("button", { name: "Search" }).click();
  await memberPage.getByPlaceholder("Search modules and records...").fill("finance");
  await expect(memberPage.getByText("Nothing found.")).toBeVisible();
  await context.close();
});

test("a role change produces a notification that can be read", async ({ browser }) => {
  const adminContext = await browser.newContext({ baseURL: "http://localhost:3100" });
  const admin = await adminContext.newPage();
  await login(admin, "shell-admin@notify.test");
  await admin.goto("/admin/users");
  const row = admin.getByTestId("user-shell-member@notify.test");
  await row.getByRole("button", { name: "Edit roles" }).click();
  await admin.getByRole("dialog").getByLabel("MARKETING").check();
  await admin.getByRole("button", { name: "Save roles" }).click();
  await expect(row).toContainText("MARKETING");

  const memberContext = await browser.newContext({ baseURL: "http://localhost:3100" });
  const member = await memberContext.newPage();
  await login(member, "shell-member@notify.test");
  await expect(member.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
  await member.getByRole("button", { name: /Notifications/ }).click();
  await expect(member.getByText("Your roles changed")).toBeVisible();
  await member.getByRole("button", { name: "Mark all read" }).click();
  await expect(member.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();

  // Someone else's notifications are out of reach.
  const adminView = await admin.request.get("/api/v1/notifications");
  expect((await adminView.json()).data.items.map((n: { title: string }) => n.title)).not.toContain("Your roles changed");

  await row.getByRole("button", { name: "Edit roles" }).click();
  await admin.getByRole("dialog").getByLabel("MARKETING").uncheck();
  await admin.getByRole("button", { name: "Save roles" }).click();
  await adminContext.close();
  await memberContext.close();
});

test("the AI panel talks to the agents, and is hidden from roles without them", async ({ page, browser }) => {
  await login(page, "shell-admin@notify.test");
  const panel = page.getByRole("dialog");
  await expect(async () => {
    await page.getByRole("button", { name: "Ask Sekani" }).click();
    await expect(panel).toBeVisible({ timeout: 3000 });
  }).toPass();
  await expect(panel.getByLabel("Agent", { exact: true })).toHaveValue("executive");
  await panel.getByLabel("Message to Sekani").fill("Hello from the panel");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByTestId("turn-agent")).toContainText("Stub reply to: Hello from the panel");

  const context = await browser.newContext({ baseURL: "http://localhost:3100" });
  const member = await context.newPage();
  await login(member, "shell-member@notify.test");
  await expect(member.getByRole("button", { name: "Ask Sekani" })).toHaveCount(0);
  await expect(member.getByTestId("voice-toggle")).toHaveCount(0);
  await context.close();
});

test("integrations show presence only, never values", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/admin/integrations");
  await expect(page.getByTestId("integration-auth")).toContainText("Set up");
  await expect(page.getByTestId("integration-encryption")).toContainText("Set up");
  await expect(page.getByTestId("integration-google")).toContainText("Not set");
  const text = await page.getByRole("main").innerText();
  expect(text).not.toContain(process.env.AUTH_SECRET!);
  expect(text).not.toContain(process.env.ENCRYPTION_KEY!);

  // A key saved on the screen is stored, shown only as set, and can be removed again.
  const card = page.getByTestId("integration-google");
  await card.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Client ID").fill("e2e-client-id.apps.googleusercontent.com");
  await page.getByLabel("Client secret").fill("sk_test_e2e_should_never_be_shown");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Set up");
  expect(await page.content()).not.toContain("sk_test_e2e_should_never_be_shown");
  await card.getByRole("button", { name: "Edit" }).click();
  // Each Remove turns into Keep once pressed, so always press the first one left.
  await page.getByRole("button", { name: "Remove" }).first().click();
  await page.getByRole("button", { name: "Remove" }).first().click();
  await expect(page.getByRole("button", { name: "Keep" })).toHaveCount(2);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Not set");
});

test("audit logs list real events and can be filtered", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/admin/audit");
  await page.getByLabel("Filter by action").fill("auth.login");
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page).toHaveURL(/action=auth\.login/);
  await expect(page.locator("tbody").getByText("shell-admin@notify.test").first()).toBeVisible();
  await expect(page.locator("tbody").getByText("invitation.bootstrap")).toHaveCount(0);
});

test("the component library renders every section and overlays open", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/admin/components");
  for (const section of ["Colours", "Buttons", "Form fields", "Overlays", "Alerts", "Tabs", "Table"]) {
    await expect(page.getByTestId(`gallery-${section}`)).toBeVisible();
  }
  await page.getByTestId("gallery-Overlays").getByRole("button", { name: "Dialog" }).click();
  await expect(page.getByRole("dialog", { name: "Example dialog" })).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("the sidebar opens as a sheet and nothing scrolls sideways", async ({ page }) => {
    await login(page, "shell-admin@notify.test");
    for (const href of ["/", "/admin/users", "/admin/audit", "/admin/components", "/crm"]) {
      await page.goto(href);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, href).toBeLessThanOrEqual(0);
    }
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Sales" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sales" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

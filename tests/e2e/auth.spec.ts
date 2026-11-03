import { expect, test, type Page } from "@playwright/test";
import { generate } from "otplib";

const ROOT = { email: "root@notify.test", password: "root-e2e-password-123" };
const STAFF = { email: "staff@notify.test", password: "staff-e2e-password-123" };

// Next.js also renders an empty role="alert" route announcer, so match our own alert element.
const alertOn = (page: Page) => page.locator('p[role="alert"]');

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe.serial("invitation-only sign-in", () => {
  let staffLink = "";

  test("protected pages send anonymous visitors to login", async ({ page }) => {
    await page.goto("/admin/users");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText("Access is by invitation only.")).toBeVisible();
  });

  test("Google is shown as unavailable when it has no credentials", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
    await expect(page.getByText("GOOGLE_CLIENT_ID")).toBeVisible();
  });

  test("seeded Super Admin sets a password through the bootstrap link", async ({ page }) => {
    await page.goto(`/invite#token=${process.env.E2E_BOOTSTRAP_TOKEN}`);
    await expect(page).toHaveURL(/\/invite$/); // token removed from the address bar
    await page.getByLabel("Your name").fill("Root Admin");
    await page.getByLabel("New password").fill(ROOT.password);
    await page.getByLabel("Confirm password").fill(ROOT.password);
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(page).toHaveURL(/\/login\?setup=1/);
  });

  test("a used link cannot be used again", async ({ page }) => {
    await page.goto(`/invite#token=${process.env.E2E_BOOTSTRAP_TOKEN}`);
    await page.getByLabel("New password").fill("attacker-password-123");
    await page.getByLabel("Confirm password").fill("attacker-password-123");
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(alertOn(page)).toContainText("invalid or has expired");
  });

  test("a password can never reach the URL, even if the form submits before the page is ready", async ({ browser }) => {
    // With scripts off, the page never hydrates: this is what a slow device sees before React loads.
    const context = await browser.newContext({ baseURL: "http://localhost:3100", javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/login");
    await expect(page.locator("form")).toHaveAttribute("method", "post");
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeDisabled();
    await context.close();
  });

  test("wrong password is refused with a generic message", async ({ page }) => {
    await login(page, ROOT.email, "not-the-right-password");
    await expect(alertOn(page)).toContainText("email or password is not correct");
  });

  test("Super Admin signs in and invites a team member", async ({ page }) => {
    await login(page, ROOT.email, ROOT.password);
    await expect(page.getByRole("heading", { name: "Welcome, Root Admin" })).toBeVisible();
    await page.locator('[data-sidebar="sidebar"]').getByRole("link", { name: "Users" }).click();
    await page.getByLabel("Email").fill(STAFF.email);
    // A click before the page has hydrated does nothing, so retry until it takes effect.
    await expect(async () => {
      await page.getByRole("form", { name: "Invite a user" }).getByLabel("TEAM_MEMBER").check({ timeout: 3000 });
    }).toPass({ timeout: 60000 });
    await page.getByRole("button", { name: "Create invitation" }).click();
    staffLink = (await page.getByTestId("invite-link").textContent()) ?? "";
    expect(staffLink).toContain("/invite#token=");
    await expect(page.getByTestId(`user-${STAFF.email}`)).toContainText("INVITED");
  });

  test("the invited user activates, signs in, and cannot reach admin pages or APIs", async ({ page }) => {
    await page.goto(staffLink);
    await page.getByLabel("New password").fill(STAFF.password);
    await page.getByLabel("Confirm password").fill(STAFF.password);
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(page).toHaveURL(/\/login\?setup=1/);

    await login(page, STAFF.email, STAFF.password);
    await expect(page.getByText("Signed in with: TEAM_MEMBER")).toBeVisible();
    await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);

    await page.goto("/admin/users");
    await expect(page).toHaveURL(/\/forbidden/);

    const users = await page.request.get("/api/v1/users");
    expect(users.status()).toBe(403);
    const me = await page.request.get("/api/v1/me");
    expect((await me.json()).data.email).toBe(STAFF.email);
  });

  test("a client-supplied claim cannot grant access: suspension applies to a live session", async ({ browser }) => {
    const staffContext = await browser.newContext();
    const staffPage = await staffContext.newPage();
    await login(staffPage, STAFF.email, STAFF.password);
    await expect(staffPage.getByText("Signed in with: TEAM_MEMBER")).toBeVisible();

    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await login(adminPage, ROOT.email, ROOT.password);
    await expect(adminPage.getByRole("heading", { name: /Welcome/ })).toBeVisible();
    await adminPage.goto("/admin/users");
    const row = adminPage.getByTestId(`user-${STAFF.email}`);
    await row.getByRole("button", { name: "Suspend" }).click();
    await expect(row).toContainText("SUSPENDED");

    expect((await staffPage.request.get("/api/v1/me")).status()).toBe(401);
    await staffPage.goto("/");
    await expect(staffPage).toHaveURL(/\/login/);

    await login(staffPage, STAFF.email, STAFF.password);
    await expect(alertOn(staffPage)).toContainText("email or password is not correct");

    await row.getByRole("button", { name: "Reactivate" }).click();
    await expect(row).toContainText("ACTIVE");

    const audit = await adminPage.request.get("/api/v1/audit-logs?action=user.status_change");
    const rows = (await audit.json()).data;
    expect(rows.length).toBe(2);
    expect(rows[0].actor.email).toBe(ROOT.email);
    await staffContext.close();
    await adminContext.close();
  });

  test("MFA enrolment protects the next sign-in", async ({ page }) => {
    await login(page, STAFF.email, STAFF.password);
    await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
    await page.goto("/account");
    await page.getByRole("button", { name: "Set up authenticator app" }).click();
    const secret = (await page.getByTestId("mfa-secret").textContent()) ?? "";
    await page.getByLabel("Authenticator code").fill(await generate({ secret }));
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(alertOn(page)).toContainText("Two-factor authentication is on");

    await page.getByRole("button", { name: "User menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    await login(page, STAFF.email, STAFF.password);
    const code = page.getByLabel("Authenticator code");
    await expect(code).toBeVisible();
    await code.fill(await generate({ secret }));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
  });
});

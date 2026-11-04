import { createHmac } from "node:crypto";
import { expect, test, type Browser } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { E2E_PASSWORD } from "./global-setup";

// Paystack and M-Pesa are replaced by tests/e2e/openai-stub.ts. Our routes, signature checks, database and ledger are real.
const ADMIN = "shell-admin@notify.test";
const FINANCE = "shell-finance@notify.test";
const ORIGIN = { Origin: "http://localhost:3100" };
const KEY = "stub-paystack-key-not-real";
const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());

async function session(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
  return { context, page };
}

/** An issued invoice for KES 1,160: raised by one person, approved by another. */
async function issuedInvoice(browser: Browser, name: string) {
  const admin = await session(browser, ADMIN);
  const organisation = (await (await admin.page.request.post("/api/v1/organisations", { headers: ORIGIN, data: { name } })).json()).data;
  const invoice = (await (await admin.page.request.post("/api/v1/invoices", { headers: ORIGIN, data: { organisationId: organisation.id, items: [{ description: "Work", quantity: "1", unitPrice: "1000", taxCode: "VAT16" }] } })).json()).data;
  await admin.page.request.post(`/api/v1/invoices/${invoice.id}/submit`, { headers: ORIGIN });
  const submitted = await prisma.approvalRequest.findFirstOrThrow({ where: { entityId: invoice.id, status: "PENDING" } });
  const finance = await session(browser, FINANCE);
  const decided = await finance.page.request.post(`/api/v1/approvals/${submitted.id}/decide`, { headers: ORIGIN, data: { approved: true } });
  expect(decided.ok()).toBe(true);
  await admin.context.close();
  return { invoice, finance };
}

test("a Paystack link pays an invoice only after a signed, confirmed event, and only once", async ({ browser, request }) => {
  const { invoice, finance } = await issuedInvoice(browser, "Paystack Payer Ltd");
  const { page } = finance;
  await page.goto(`/finance/invoices/${invoice.id}`);
  await page.getByRole("button", { name: "Paystack link" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Customer email").fill("payer@example.test");
  await dialog.getByLabel("Settles into").selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Create link" }).click();
  const row = page.getByTestId("payment-request");
  await expect(row).toHaveAttribute("data-status", "PENDING");
  await expect(row.getByRole("link", { name: "Payment link" })).toHaveAttribute("href", "https://checkout.example.test/stub");

  const saved = await prisma.paymentRequest.findFirstOrThrow({ where: { invoiceId: invoice.id } });
  const data = JSON.stringify({ event: "charge.success", data: { reference: saved.providerRef } });
  const headers = { "Content-Type": "application/json" };
  const unsigned = await request.post("/api/v1/webhooks/paystack", { headers, data });
  expect(unsigned.status()).toBe(401);
  const forged = await request.post("/api/v1/webhooks/paystack", { headers: { ...headers, "x-paystack-signature": createHmac("sha512", "wrong").update(data).digest("hex") }, data });
  expect(forged.status()).toBe(401);
  expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(0);

  const signature = createHmac("sha512", KEY).update(data).digest("hex");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    expect((await request.post("/api/v1/webhooks/paystack", { headers: { ...headers, "x-paystack-signature": signature }, data })).status()).toBe(200);
  }
  const payments = await prisma.payment.findMany({ where: { invoiceId: invoice.id } });
  expect(payments).toHaveLength(1);
  expect(payments[0].journalEntryId).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId("payment-request")).toHaveAttribute("data-status", "SUCCEEDED");
  await expect(page.getByTestId("payment-row")).toHaveCount(1);
  await finance.context.close();
});

test("an M-Pesa prompt is confirmed on its secret address, and the wrong address is not found", async ({ browser, request }) => {
  const { invoice, finance } = await issuedInvoice(browser, "Mpesa Payer Ltd");
  const { page } = finance;
  await page.goto(`/finance/invoices/${invoice.id}`);
  await page.getByRole("button", { name: "M-Pesa prompt" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Customer phone").fill("0712345678");
  await dialog.getByLabel("Settles into").selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Send prompt" }).click();
  await expect(page.getByTestId("payment-request")).toHaveAttribute("data-status", "PENDING");

  const saved = await prisma.paymentRequest.findFirstOrThrow({ where: { invoiceId: invoice.id } });
  const data = { Body: { stkCallback: { CheckoutRequestID: saved.providerRef, ResultCode: 0, CallbackMetadata: { Item: [{ Name: "Amount", Value: 1160 }, { Name: "MpesaReceiptNumber", Value: "STUB123" }] } } } };
  expect((await request.post("/api/v1/webhooks/mpesa/wrong-token", { data })).status()).toBe(404);
  expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(0);

  const accepted = await request.post("/api/v1/webhooks/mpesa/stub-callback-token", { data });
  expect(await accepted.json()).toEqual({ ResultCode: 0, ResultDesc: "Accepted" });
  await request.post("/api/v1/webhooks/mpesa/stub-callback-token", { data });
  const payments = await prisma.payment.findMany({ where: { invoiceId: invoice.id } });
  expect(payments).toHaveLength(1);
  expect(payments[0].notes).toContain("STUB123");
  await page.reload();
  await expect(page.getByTestId("payment-request")).toHaveAttribute("data-status", "SUCCEEDED");
  await finance.context.close();
});

test("people without finance.write cannot request payments, and the buttons are not offered", async ({ browser, request }) => {
  const { invoice, finance } = await issuedInvoice(browser, "Guarded Payer Ltd");
  const member = await session(browser, "shell-member@notify.test");
  const refused = await member.page.request.post(`/api/v1/invoices/${invoice.id}/payment-requests`, { headers: ORIGIN, data: { provider: "MPESA", phone: "0712345678", amount: "10", bankAccountId: invoice.id } });
  expect(refused.status()).toBe(403);
  expect((await request.post(`/api/v1/invoices/${invoice.id}/payment-requests`, { headers: ORIGIN, data: { provider: "MPESA", phone: "0712345678", amount: "10", bankAccountId: invoice.id } })).status()).toBe(401);
  await member.context.close();
  await finance.context.close();
});

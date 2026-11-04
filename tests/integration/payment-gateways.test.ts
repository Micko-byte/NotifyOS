import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { AppError } from "../../packages/services/src/errors";
import { decideApproval } from "../../packages/services/src/approvals";
import { createOrganisation } from "../../packages/services/src/crm";
import { createInvoice, submitInvoice } from "../../packages/services/src/finance";
import { loadSessionUser } from "../../packages/services/src/identity";
import { checkPaymentRequest, handleMpesaWebhook, handlePaystackWebhook, mpesaPassword, mpesaTimestamp, normaliseKenyanPhone, paystackSignature, requestMpesaPayment, requestPaystackPayment, type Http } from "../../packages/services/src/payment-gateways";
import { integrationStatuses } from "../../packages/services/src/integrations";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const KEY = "paystack-test-key";
const TOKEN = "callback-token-for-tests";
const VARIABLES = { PAYSTACK_SECRET_KEY: KEY, MPESA_CONSUMER_KEY: "ck", MPESA_CONSUMER_SECRET: "cs", MPESA_SHORTCODE: "174379", MPESA_PASSKEY: "pk", MPESA_CALLBACK_TOKEN: TOKEN, AUTH_URL: "https://os.example.test" };

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let finance: Actor, approver: Actor;
let invoiceId: string, bankAccountId: string;

/** Answers like the provider, and records every call. */
function provider(answers: { verify?: unknown; query?: unknown; queryStatus?: number; refuse?: boolean } = {}) {
  const calls: { url: string; body: Record<string, unknown> | null; auth: string | null }[] = [];
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, auth: new Headers(init?.headers).get("authorization") });
    const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });
    if (answers.refuse) return reply({ message: "secret account detail" }, 400);
    if (url.includes("/oauth/v1/generate")) return reply({ access_token: "tok", expires_in: 3599 });
    if (url.includes("/transaction/initialize")) return reply({ status: true, data: { authorization_url: "https://checkout.example.test/abc", reference: "x" } });
    if (url.includes("/transaction/verify/")) return reply(answers.verify ?? { status: true, data: { status: "success", amount: 116000, currency: "KES", paid_at: new Date().toISOString() } });
    if (url.includes("/stkpush/v1/processrequest")) return reply({ ResponseCode: "0", CheckoutRequestID: `ws_CO_${crypto.randomUUID()}`, MerchantRequestID: "m1" });
    if (url.includes("/stkpushquery/")) return reply(answers.query ?? { ResultCode: "0", ResultDesc: "Paid" }, answers.queryStatus ?? 200);
    throw new Error(`Unexpected call to ${url}`);
  }) as Http;
  return { http, calls };
}

const paystackEvent = (reference: string, event = "charge.success") => JSON.stringify({ event, data: { reference, amount: 116000, currency: "KES" } });
const signed = (body: string) => paystackSignature(body, KEY);
const mpesaEvent = (checkoutId: string, resultCode = 0, amount = 1160) => JSON.stringify({ Body: { stkCallback: { MerchantRequestID: "m1", CheckoutRequestID: checkoutId, ResultCode: resultCode, ResultDesc: "x", CallbackMetadata: { Item: [{ Name: "Amount", Value: amount }, { Name: "MpesaReceiptNumber", Value: "ABC123XYZ" }, { Name: "PhoneNumber", Value: 254712345678 }] } } } });

const invoice = () => prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
const requestPaystack = (http: Http) => requestPaystackPayment(prisma, finance, { invoiceId, amount: "1160.00", bankAccountId, email: "payer@example.test" }, http);
const requestMpesa = (http: Http) => requestMpesaPayment(prisma, finance, { invoiceId, amount: "1160.00", bankAccountId, phone: "0712345678" }, http);

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  assertTestDatabase();
  for (const [name, value] of Object.entries(VARIABLES)) { saved[name] = process.env[name]; process.env[name] = value; }
});
afterAll(async () => {
  for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  await prisma.$disconnect();
});
afterEach(() => { for (const [name, value] of Object.entries(VARIABLES)) process.env[name] = value; });
beforeEach(async () => {
  await resetDatabase(prisma);
  finance = await actorFor("finance@example.test", ["FINANCE"]);
  approver = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
  const organisation = await createOrganisation(prisma, approver, { name: "Payer Ltd" });
  const draft = await createInvoice(prisma, approver, { organisationId: organisation.id, items: [{ description: "Work", quantity: "1", unitPrice: "1000", taxCode: "VAT16" }] });
  invoiceId = draft.id;
  await submitInvoice(prisma, approver, invoiceId);
  const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { entityId: invoiceId, status: "PENDING" } });
  await decideApproval(prisma, finance, approval.id, { approved: true });
  bankAccountId = (await prisma.account.findFirstOrThrow({ where: { isCash: true, active: true } })).id;
});

describe("helpers", () => {
  it("normalises Kenyan numbers and refuses anything else", () => {
    for (const phone of ["0712345678", "+254712345678", "254712345678", "0112345678", "0712 345 678"]) expect(normaliseKenyanPhone(phone)).toMatch(/^254[17]\d{8}$/);
    for (const phone of ["12345", "0812345678", "+14155550100", "07123456789"]) expect(() => normaliseKenyanPhone(phone)).toThrow("Kenyan");
  });

  it("builds the M-Pesa timestamp in Nairobi time, and the password from it", () => {
    expect(mpesaTimestamp(new Date("2026-11-04T21:30:05Z"))).toBe("20261105003005");
    expect(Buffer.from(mpesaPassword("174379", "pk", "20261105003005"), "base64").toString()).toBe("174379pk20261105003005");
  });
});

describe("missing credentials", () => {
  it("says which variable is missing, and never pretends", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;
    delete process.env.MPESA_PASSKEY;
    const { http, calls } = provider();
    await expect(requestPaystack(http)).rejects.toThrow("PAYSTACK_SECRET_KEY");
    await expect(requestMpesa(http)).rejects.toThrow("MPESA_PASSKEY");
    await expect(handlePaystackWebhook(prisma, "{}", "x", http)).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(0);
    expect(await prisma.paymentRequest.count()).toBe(0);
    expect((await invoice()).status).toBe("ISSUED");
  });

  it("the status list reports every M-Pesa variable", () => {
    const mpesa = integrationStatuses().find((entry) => entry.key === "mpesa")!;
    expect(mpesa.configured).toBe(true);
    delete process.env.MPESA_CALLBACK_TOKEN;
    expect(integrationStatuses().find((entry) => entry.key === "mpesa")!.configured).toBe(false);
  });
});

describe("Paystack", () => {
  it("asks for the amount in cents, against the invoice, and keeps the link", async () => {
    const { http, calls } = provider();
    const request = await requestPaystack(http);
    expect(request).toMatchObject({ status: "PENDING", paymentUrl: "https://checkout.example.test/abc", providerRef: request.id });
    expect(calls[0].auth).toBe(`Bearer ${KEY}`);
    expect(calls[0].body).toMatchObject({ amount: "116000", currency: "KES", email: "payer@example.test", reference: request.id });
    expect((await invoice()).status).toBe("ISSUED");
  });

  it("a provider refusal fails the request, and hides the provider's words", async () => {
    const error = await requestPaystack(provider({ refuse: true }).http).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.message).not.toContain("secret account detail");
    expect((await prisma.paymentRequest.findFirstOrThrow()).status).toBe("FAILED");
  });

  it("refuses more than is owed, and a non-cash account", async () => {
    const { http } = provider();
    await expect(requestPaystackPayment(prisma, finance, { invoiceId, amount: "1160.01", bankAccountId, email: "a@example.test" }, http)).rejects.toThrow("still owed");
    const other = await prisma.account.findFirstOrThrow({ where: { isCash: false } });
    await expect(requestPaystackPayment(prisma, finance, { invoiceId, amount: "10", bankAccountId: other.id, email: "a@example.test" }, http)).rejects.toThrow("bank or cash");
  });

  it("a signed event, confirmed by Paystack, posts once however often it arrives", async () => {
    const { http, calls } = provider();
    const request = await requestPaystack(http);
    const body = paystackEvent(request.id);
    await expect(handlePaystackWebhook(prisma, body, signed(body), http)).resolves.toMatchObject({ handled: true });
    await expect(handlePaystackWebhook(prisma, body, signed(body), http)).resolves.toMatchObject({ duplicate: true });

    const paid = await invoice();
    expect(paid.status).toBe("PAID");
    expect(paid.payments).toHaveLength(1);
    expect(paid.payments[0]).toMatchObject({ provider: "PAYSTACK", providerRef: request.id, createdById: null });
    expect(paid.payments[0].journalEntryId).toBeTruthy();
    expect(calls.filter((call) => call.url.includes("/verify/"))).toHaveLength(1);
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("SUCCEEDED");
    expect(await prisma.webhookEvent.count({ where: { provider: "PAYSTACK" } })).toBe(1);
  });

  it("two copies at the same moment still post once", async () => {
    const { http } = provider();
    const request = await requestPaystack(http);
    const body = paystackEvent(request.id);
    await Promise.all([handlePaystackWebhook(prisma, body, signed(body), http), handlePaystackWebhook(prisma, body, signed(body), http), handlePaystackWebhook(prisma, body, signed(body), http)]);
    const paid = await invoice();
    expect(paid.payments).toHaveLength(1);
    expect(paid.status).toBe("PAID");
    expect(await prisma.journalEntry.count({ where: { sourceType: "PAYMENT" } })).toBe(1);
  });

  it("refuses a missing or wrong signature, and one for a changed body", async () => {
    const { http, calls } = provider();
    const request = await requestPaystack(http);
    const body = paystackEvent(request.id);
    await expect(handlePaystackWebhook(prisma, body, null, http)).rejects.toMatchObject({ status: 401 });
    await expect(handlePaystackWebhook(prisma, body, "0".repeat(128), http)).rejects.toMatchObject({ status: 401 });
    await expect(handlePaystackWebhook(prisma, `${body} `, signed(body), http)).rejects.toMatchObject({ status: 401 });
    expect(calls.filter((call) => call.url.includes("/verify/"))).toHaveLength(0);
    expect((await invoice()).payments).toHaveLength(0);
  });

  it("does not take the event's word: a signed event Paystack denies posts nothing", async () => {
    const { http } = provider({ verify: { status: true, data: { status: "failed", amount: 116000, currency: "KES" } } });
    const request = await requestPaystack(http);
    const body = paystackEvent(request.id);
    await handlePaystackWebhook(prisma, body, signed(body), http);
    expect((await invoice()).payments).toHaveLength(0);
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("FAILED");
  });

  it("a different amount goes to a person, and posts nothing", async () => {
    const { http } = provider({ verify: { status: true, data: { status: "success", amount: 100, currency: "KES" } } });
    const request = await requestPaystack(http);
    const body = paystackEvent(request.id);
    await handlePaystackWebhook(prisma, body, signed(body), http);
    expect((await invoice()).payments).toHaveLength(0);
    const after = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(after.status).toBe("NEEDS_REVIEW");
    expect(after.failureReason).toContain("KES 1.00");
    expect(await prisma.notification.count({ where: { userId: finance.id, title: "A payment needs review" } })).toBe(1);
  });

  it("money that cannot be applied goes to a person, and stops the retries", async () => {
    const { http } = provider();
    const first = await requestPaystack(http);
    const second = await requestPaystack(http);
    const one = paystackEvent(first.id);
    const two = paystackEvent(second.id);
    await handlePaystackWebhook(prisma, one, signed(one), http);
    await expect(handlePaystackWebhook(prisma, two, signed(two), http)).resolves.toMatchObject({ handled: true });
    expect((await invoice()).payments).toHaveLength(1);
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("NEEDS_REVIEW");
  });

  it("ignores other events and references it never issued", async () => {
    const { http, calls } = provider();
    const transfer = paystackEvent("anything", "transfer.success");
    await expect(handlePaystackWebhook(prisma, transfer, signed(transfer), http)).resolves.toMatchObject({ handled: false });
    const unknown = paystackEvent("not-ours");
    await expect(handlePaystackWebhook(prisma, unknown, signed(unknown), http)).resolves.toMatchObject({ handled: false });
    expect(calls).toHaveLength(0);
  });

  it("a person can check a request whose event never came", async () => {
    const { http } = provider();
    const request = await requestPaystack(http);
    expect((await checkPaymentRequest(prisma, request.id, http)).status).toBe("SUCCEEDED");
    expect((await invoice()).status).toBe("PAID");
    // Nothing more happens when it is checked again.
    expect((await checkPaymentRequest(prisma, request.id, http)).status).toBe("SUCCEEDED");
    expect((await invoice()).payments).toHaveLength(1);
  });

  it("a reversed payment stays reversed when the event repeats", async () => {
    const { http } = provider();
    const request = await requestPaystack(http);
    const body = paystackEvent(request.id);
    await handlePaystackWebhook(prisma, body, signed(body), http);
    const { reversePayment } = await import("../../packages/services/src/finance");
    await reversePayment(prisma, finance, (await invoice()).payments[0].id, { reason: "Refunded" });
    await handlePaystackWebhook(prisma, body, signed(body), http);
    const after = await invoice();
    expect(after.payments).toHaveLength(1);
    expect(after.status).toBe("ISSUED");
  });
});

describe("M-Pesa", () => {
  it("sends the prompt with its secret callback address", async () => {
    const { http, calls } = provider();
    const request = await requestMpesa(http);
    expect(request.phone).toBe("254712345678");
    const push = calls.find((call) => call.url.includes("processrequest"))!;
    expect(push.auth).toBe("Bearer tok");
    expect(push.body).toMatchObject({ Amount: "1160", PartyA: "254712345678", PartyB: "174379", TransactionType: "CustomerPayBillOnline", CallBackURL: `https://os.example.test/api/v1/webhooks/mpesa/${TOKEN}` });
  });

  it("refuses part of a shilling", async () => {
    const { http } = provider();
    await expect(requestMpesaPayment(prisma, finance, { invoiceId, amount: "10.50", bankAccountId, phone: "0712345678" }, http)).rejects.toThrow("whole shillings");
  });

  it("a callback confirmed by Daraja posts once, and keeps the receipt", async () => {
    const { http, calls } = provider();
    const request = await requestMpesa(http);
    const body = mpesaEvent(request.providerRef!);
    await expect(handleMpesaWebhook(prisma, TOKEN, body, http)).resolves.toMatchObject({ handled: true });
    await expect(handleMpesaWebhook(prisma, TOKEN, body, http)).resolves.toMatchObject({ duplicate: true });
    const paid = await invoice();
    expect(paid.status).toBe("PAID");
    expect(paid.payments).toHaveLength(1);
    expect(paid.payments[0].notes).toContain("ABC123XYZ");
    expect(calls.filter((call) => call.url.includes("stkpushquery"))).toHaveLength(1);
  });

  it("refuses the wrong address before reading anything", async () => {
    const { http, calls } = provider();
    const request = await requestMpesa(http);
    const before = calls.length;
    await expect(handleMpesaWebhook(prisma, "wrong", mpesaEvent(request.providerRef!), http)).rejects.toMatchObject({ status: 404 });
    expect(calls.length).toBe(before);
    expect((await invoice()).payments).toHaveLength(0);
  });

  it("a forged success that Daraja denies posts nothing", async () => {
    const { http } = provider({ query: { ResultCode: "1032", ResultDesc: "Request cancelled by user" } });
    const request = await requestMpesa(http);
    await handleMpesaWebhook(prisma, TOKEN, mpesaEvent(request.providerRef!), http);
    expect((await invoice()).payments).toHaveLength(0);
    const after = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(after.status).toBe("FAILED");
    expect(after.failureReason).toContain("cancelled");
  });

  it("a different amount goes to a person", async () => {
    const { http } = provider();
    const request = await requestMpesa(http);
    await handleMpesaWebhook(prisma, TOKEN, mpesaEvent(request.providerRef!, 0, 5), http);
    expect((await invoice()).payments).toHaveLength(0);
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("NEEDS_REVIEW");
  });

  it("while Daraja is still waiting, nothing changes and a later callback still works", async () => {
    const waiting = provider({ query: { errorCode: "500.001.1001", errorMessage: "The transaction is being processed" }, queryStatus: 400 });
    const request = await requestMpesa(waiting.http);
    await expect(handleMpesaWebhook(prisma, TOKEN, mpesaEvent(request.providerRef!), waiting.http)).resolves.toMatchObject({ handled: false });
    expect((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("PENDING");
    await handleMpesaWebhook(prisma, TOKEN, mpesaEvent(request.providerRef!), provider().http);
    expect((await invoice()).status).toBe("PAID");
  });

  it("ignores a checkout it never started", async () => {
    const { http } = provider();
    await expect(handleMpesaWebhook(prisma, TOKEN, mpesaEvent("ws_CO_unknown"), http)).resolves.toMatchObject({ handled: false });
  });
});

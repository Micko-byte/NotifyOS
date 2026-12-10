import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentRequest, PrismaClient } from "@prisma/client";
import { AccountingError } from "./accounting";
import { audit } from "./audit";
import { AppError, badRequest, conflict, notConfigured, notFound, unauthenticated } from "./errors";
import { recordPayment } from "./finance";
import { configValue } from "./integration-config";
import { dec } from "./ledger";
import { notify } from "./notifications";
import type { AuthUser } from "./rbac";

/**
 * Paystack and M-Pesa. A provider's message is never believed on its own: Paystack's is signed, M-Pesa's arrives on a secret
 * address, and both are then confirmed by asking the provider directly before anything reaches the ledger.
 * recordPayment does the posting, and the unique provider and reference on Payment means a repeat can never post twice.
 */
export type Http = typeof fetch;
type Provider = "PAYSTACK" | "MPESA";

const paystackBase = () => process.env.PAYSTACK_BASE_URL || "https://api.paystack.co";
const mpesaBase = () => process.env.MPESA_BASE_URL || (configValue("MPESA_ENV") === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke");

function publicUrl() {
  const url = process.env.AUTH_URL;
  if (!url) throw notConfigured("AUTH_URL is not set, so the provider cannot be told where to reply");
  return url.replace(/\/$/, "");
}

function paystackKey() {
  const key = configValue("PAYSTACK_SECRET_KEY");
  if (!key) throw notConfigured("PAYSTACK_SECRET_KEY is not set, so Paystack is off. Payments can still be recorded by hand");
  return key;
}

const MPESA_VARIABLES = ["MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_PASSKEY", "MPESA_CALLBACK_TOKEN"] as const;

function mpesaSettings() {
  const missing = MPESA_VARIABLES.filter((name) => !configValue(name));
  if (missing.length) throw notConfigured(`${missing.join(", ")} not set, so M-Pesa is off. Payments can still be recorded by hand`);
  return {
    consumerKey: configValue("MPESA_CONSUMER_KEY")!, consumerSecret: configValue("MPESA_CONSUMER_SECRET")!, shortcode: configValue("MPESA_SHORTCODE")!,
    passkey: configValue("MPESA_PASSKEY")!, callbackToken: configValue("MPESA_CALLBACK_TOKEN")!,
  };
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function paystackSignature(rawBody: string, key: string) {
  return createHmac("sha512", key).update(rawBody).digest("hex");
}

/** Accepts 07XXXXXXXX, 01XXXXXXXX, +2547XXXXXXXX and 2547XXXXXXXX. Returns 254XXXXXXXXX. */
export function normaliseKenyanPhone(input: string) {
  const digits = input.replace(/[\s()-]/g, "").replace(/^\+/, "");
  const national = digits.startsWith("254") ? digits.slice(3) : digits.startsWith("0") ? digits.slice(1) : digits;
  if (!/^[17]\d{8}$/.test(national)) throw badRequest("Enter a Kenyan mobile number, such as 0712345678");
  return `254${national}`;
}

/** Nairobi time as YYYYMMDDHHmmss, the form Daraja expects. */
export function mpesaTimestamp(now = new Date()) {
  return new Date(now.getTime() + 3 * 3600000).toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

export function mpesaPassword(shortcode: string, passkey: string, timestamp: string) {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
}

async function providerJson(response: Response, name: string) {
  const json = await response.json().catch(() => null) as Record<string, unknown> | null;
  // The provider's own words are not passed on: they can carry details of the account.
  if (!response.ok || !json) throw new AppError("provider_error", 502, `${name} refused the request (status ${response.status})`);
  return json;
}

async function callProvider(http: Http, name: string, url: string, init: RequestInit) {
  try {
    return await http(url, { ...init, signal: AbortSignal.timeout(30000) });
  } catch {
    throw new AppError("provider_error", 502, `${name} could not be reached`);
  }
}

async function mpesaToken(http: Http, settings: ReturnType<typeof mpesaSettings>) {
  const basic = Buffer.from(`${settings.consumerKey}:${settings.consumerSecret}`).toString("base64");
  const response = await callProvider(http, "M-Pesa", `${mpesaBase()}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${basic}` } });
  const json = await providerJson(response, "M-Pesa");
  if (typeof json.access_token !== "string") throw new AppError("provider_error", 502, "M-Pesa did not issue a token");
  return json.access_token;
}

// ---- Requesting a payment --------------------------------------------------------------------------------------

async function checkPayable(db: PrismaClient, input: { invoiceId: string; amount: string; bankAccountId: string }) {
  const invoice = await db.invoice.findUnique({ where: { id: input.invoiceId }, include: { payments: { where: { reversedAt: null } } } });
  if (!invoice) throw notFound("Invoice not found");
  if (invoice.status !== "ISSUED" && invoice.status !== "PARTIALLY_PAID") throw conflict("Only an issued invoice can receive a payment");
  const amount = dec(input.amount);
  if (amount.lte(0)) throw badRequest("The amount must be above zero");
  const paid = invoice.payments.reduce((sum, payment) => sum.plus(payment.amount.toString()), dec(0));
  if (amount.gt(dec(invoice.total.toString()).minus(paid))) throw conflict("This is more than is still owed on the invoice");
  const account = await db.account.findUnique({ where: { id: input.bankAccountId } });
  if (!account?.isCash || !account.active) throw badRequest("Choose an active bank or cash account");
  return { invoice, amount };
}

export async function requestPaystackPayment(db: PrismaClient, actor: AuthUser, input: { invoiceId: string; amount: string; bankAccountId: string; email: string }, http: Http = fetch) {
  const key = paystackKey();
  const callback = publicUrl();
  const { invoice, amount } = await checkPayable(db, input);
  const request = await db.paymentRequest.create({
    data: { invoiceId: invoice.id, provider: "PAYSTACK", amount: amount.toFixed(2), currency: invoice.currency, bankAccountId: input.bankAccountId, email: input.email, createdById: actor.id },
  });
  try {
    const response = await callProvider(http, "Paystack", `${paystackBase()}/transaction/initialize`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: input.email, amount: amount.times(100).toFixed(0), currency: invoice.currency, reference: request.id,
        callback_url: `${callback}/finance/invoices/${invoice.id}`, metadata: { invoice: invoice.number },
      }),
    });
    const json = await providerJson(response, "Paystack");
    const url = (json.data as { authorization_url?: unknown } | undefined)?.authorization_url;
    if (typeof url !== "string") throw new AppError("provider_error", 502, "Paystack did not return a payment link");
    const updated = await db.paymentRequest.update({ where: { id: request.id }, data: { providerRef: request.id, paymentUrl: url } });
    await audit(db, { actorId: actor.id, action: "payment_request.create", entity: "PaymentRequest", entityId: request.id, meta: { provider: "PAYSTACK", invoice: invoice.number, amount: amount.toFixed(2) } });
    return updated;
  } catch (error) {
    await db.paymentRequest.update({ where: { id: request.id }, data: { status: "FAILED", failureReason: error instanceof Error ? error.message : "Request failed" } });
    throw error;
  }
}

export async function requestMpesaPayment(db: PrismaClient, actor: AuthUser, input: { invoiceId: string; amount: string; bankAccountId: string; phone: string }, http: Http = fetch) {
  const settings = mpesaSettings();
  const callback = publicUrl();
  const phone = normaliseKenyanPhone(input.phone);
  const { invoice, amount } = await checkPayable(db, input);
  if (invoice.currency !== "KES") throw badRequest("M-Pesa only takes KES");
  if (!amount.isInteger()) throw badRequest("M-Pesa only takes whole shillings");
  const request = await db.paymentRequest.create({
    data: { invoiceId: invoice.id, provider: "MPESA", amount: amount.toFixed(2), currency: "KES", bankAccountId: input.bankAccountId, phone, createdById: actor.id },
  });
  try {
    const token = await mpesaToken(http, settings);
    const timestamp = mpesaTimestamp();
    const response = await callProvider(http, "M-Pesa", `${mpesaBase()}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: settings.shortcode, Password: mpesaPassword(settings.shortcode, settings.passkey, timestamp), Timestamp: timestamp,
        TransactionType: "CustomerPayBillOnline", Amount: amount.toFixed(0), PartyA: phone, PartyB: settings.shortcode, PhoneNumber: phone,
        CallBackURL: `${callback}/api/v1/webhooks/mpesa/${settings.callbackToken}`, AccountReference: invoice.number.slice(0, 12), TransactionDesc: "Invoice",
      }),
    });
    const json = await providerJson(response, "M-Pesa");
    if (typeof json.CheckoutRequestID !== "string" || String(json.ResponseCode) !== "0") throw new AppError("provider_error", 502, "M-Pesa did not accept the request");
    const updated = await db.paymentRequest.update({ where: { id: request.id }, data: { providerRef: json.CheckoutRequestID } });
    await audit(db, { actorId: actor.id, action: "payment_request.create", entity: "PaymentRequest", entityId: request.id, meta: { provider: "MPESA", invoice: invoice.number, amount: amount.toFixed(2) } });
    return updated;
  } catch (error) {
    await db.paymentRequest.update({ where: { id: request.id }, data: { status: "FAILED", failureReason: error instanceof Error ? error.message : "Request failed" } });
    throw error;
  }
}

export function listPaymentRequests(db: PrismaClient, invoiceId: string) {
  return db.paymentRequest.findMany({ where: { invoiceId }, orderBy: { createdAt: "desc" } });
}

// ---- Confirming with the provider ------------------------------------------------------------------------------

type Confirmation = { outcome: "paid"; paidAt: Date; note: string | null } | { outcome: "failed"; reason: string } | { outcome: "mismatch"; reason: string } | { outcome: "pending" };

async function confirmPaystack(request: PaymentRequest, http: Http): Promise<Confirmation> {
  const response = await callProvider(http, "Paystack", `${paystackBase()}/transaction/verify/${encodeURIComponent(request.providerRef ?? request.id)}`, { headers: { Authorization: `Bearer ${paystackKey()}` } });
  const data = (await providerJson(response, "Paystack")).data as { status?: string; amount?: number | string; currency?: string; paid_at?: string } | undefined;
  if (!data?.status) throw new AppError("provider_error", 502, "Paystack gave no status");
  if (data.status === "failed" || data.status === "abandoned") return { outcome: "failed", reason: `Paystack reports the payment ${data.status}` };
  if (data.status !== "success") return { outcome: "pending" };
  const expected = dec(request.amount.toString()).times(100);
  if (!expected.eq(dec(String(data.amount ?? "0"))) || data.currency !== request.currency) {
    return { outcome: "mismatch", reason: `Paystack reports ${data.currency} ${dec(String(data.amount ?? "0")).div(100).toFixed(2)}, but ${request.currency} ${dec(request.amount.toString()).toFixed(2)} was requested` };
  }
  return { outcome: "paid", paidAt: data.paid_at ? new Date(data.paid_at) : new Date(), note: null };
}

async function confirmMpesa(request: PaymentRequest, http: Http, callback?: { receipt: string | null; amount: string | null }): Promise<Confirmation> {
  const settings = mpesaSettings();
  const token = await mpesaToken(http, settings);
  const timestamp = mpesaTimestamp();
  const response = await callProvider(http, "M-Pesa", `${mpesaBase()}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ BusinessShortCode: settings.shortcode, Password: mpesaPassword(settings.shortcode, settings.passkey, timestamp), Timestamp: timestamp, CheckoutRequestID: request.providerRef }),
  });
  const json = await response.json().catch(() => null) as { ResultCode?: unknown; ResultDesc?: unknown } | null;
  // While the customer is still deciding, Daraja answers the query with an error and no result.
  if (json?.ResultCode === undefined) {
    if (response.status >= 500 || !json) throw new AppError("provider_error", 502, `M-Pesa could not confirm the payment (status ${response.status})`);
    return { outcome: "pending" };
  }
  if (String(json.ResultCode) !== "0") return { outcome: "failed", reason: typeof json.ResultDesc === "string" ? json.ResultDesc.slice(0, 200) : "M-Pesa reports the payment failed" };
  if (callback?.amount && !dec(callback.amount).eq(dec(request.amount.toString()))) {
    return { outcome: "mismatch", reason: `M-Pesa reports KES ${dec(callback.amount).toFixed(2)}, but KES ${dec(request.amount.toString()).toFixed(2)} was requested` };
  }
  return { outcome: "paid", paidAt: new Date(), note: callback?.receipt ? `M-Pesa receipt ${callback.receipt}` : null };
}

/** Money has moved but cannot be applied automatically, so a person has to look at it. */
async function needsReview(db: PrismaClient, request: PaymentRequest, reason: string) {
  await db.paymentRequest.update({ where: { id: request.id }, data: { status: "NEEDS_REVIEW", failureReason: reason } });
  await audit(db, { actorId: null, action: "payment_request.needs_review", entity: "PaymentRequest", entityId: request.id, meta: { provider: request.provider, reason } });
  const people = await db.user.findMany({ where: { status: "ACTIVE", roles: { some: { role: { permissions: { some: { permission: { key: "finance.write" } } } } } } }, select: { id: true } });
  for (const person of people) await notify(db, { userId: person.id, title: "A payment needs review", body: reason, href: `/finance/invoices/${request.invoiceId}` });
}

/** Safe to call any number of times. Provider or database trouble is thrown, so the provider retries or a person can check again. */
async function settle(db: PrismaClient, request: PaymentRequest, confirmation: Confirmation) {
  if (request.status === "SUCCEEDED") return request;
  if (confirmation.outcome === "pending") return request;
  if (confirmation.outcome === "failed") {
    const updated = await db.paymentRequest.update({ where: { id: request.id }, data: { status: "FAILED", failureReason: confirmation.reason } });
    await audit(db, { actorId: null, action: "payment_request.fail", entity: "PaymentRequest", entityId: request.id, meta: { provider: request.provider } });
    return updated;
  }
  if (confirmation.outcome === "mismatch") {
    await needsReview(db, request, confirmation.reason);
    return db.paymentRequest.findUniqueOrThrow({ where: { id: request.id } });
  }

  const reference = request.providerRef ?? request.id;
  try {
    await recordPayment(db, null, {
      invoiceId: request.invoiceId, amount: request.amount.toString(), date: confirmation.paidAt, bankAccountId: request.bankAccountId,
      provider: request.provider, providerRef: reference, notes: confirmation.note,
    });
  } catch (error) {
    // A repeat of a payment already posted is the expected case. Anything else this code understands needs a person.
    const posted = await db.payment.findUnique({ where: { provider_providerRef: { provider: request.provider, providerRef: reference } } });
    if (!posted) {
      if (error instanceof AppError || error instanceof AccountingError) {
        await needsReview(db, request, `The money arrived, but could not be posted: ${error.message}`);
        return db.paymentRequest.findUniqueOrThrow({ where: { id: request.id } });
      }
      throw error;
    }
  }
  return db.paymentRequest.update({ where: { id: request.id }, data: { status: "SUCCEEDED", failureReason: null } });
}

/** Asks the provider for the current state of a request, for when its message never arrived. */
export async function checkPaymentRequest(db: PrismaClient, id: string, http: Http = fetch) {
  const request = await db.paymentRequest.findUnique({ where: { id } });
  if (!request) throw notFound("Payment request not found");
  if (request.status !== "PENDING") return request;
  if (!request.providerRef) throw conflict("The provider never accepted this request");
  return settle(db, request, request.provider === "PAYSTACK" ? await confirmPaystack(request, http) : await confirmMpesa(request, http));
}

async function logEvent(db: PrismaClient, provider: Provider, eventId: string) {
  await db.webhookEvent.createMany({ data: [{ provider, eventId }], skipDuplicates: true });
}

async function alreadyHandled(db: PrismaClient, provider: Provider, eventId: string) {
  return Boolean(await db.webhookEvent.findUnique({ where: { provider_eventId: { provider, eventId } } }));
}

// ---- Webhooks ----------------------------------------------------------------------------------------------------

export async function handlePaystackWebhook(db: PrismaClient, rawBody: string, signature: string | null, http: Http = fetch) {
  const key = paystackKey();
  if (!signature || !safeEqual(paystackSignature(rawBody, key), signature)) throw unauthenticated("The signature does not match");
  let event: { event?: unknown; data?: { reference?: unknown } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    throw badRequest("Body is not valid JSON");
  }
  const reference = event.data?.reference;
  if (event.event !== "charge.success" || typeof reference !== "string") return { handled: false };
  const eventId = `charge.success:${reference}`;
  if (await alreadyHandled(db, "PAYSTACK", eventId)) return { handled: false, duplicate: true };
  const request = await db.paymentRequest.findUnique({ where: { provider_providerRef: { provider: "PAYSTACK", providerRef: reference } } });
  if (!request) return { handled: false };
  await settle(db, request, await confirmPaystack(request, http));
  await logEvent(db, "PAYSTACK", eventId);
  return { handled: true };
}

type MpesaItem = { Name?: unknown; Value?: unknown };

export async function handleMpesaWebhook(db: PrismaClient, token: string, rawBody: string, http: Http = fetch) {
  const settings = mpesaSettings();
  // Daraja signs nothing, so the secret address is the first check and the query to Daraja below is the second.
  if (!safeEqual(token, settings.callbackToken)) throw notFound();
  let callback: { MerchantRequestID?: unknown; CheckoutRequestID?: unknown; ResultCode?: unknown; CallbackMetadata?: { Item?: MpesaItem[] } } | undefined;
  try {
    callback = JSON.parse(rawBody)?.Body?.stkCallback;
  } catch {
    throw badRequest("Body is not valid JSON");
  }
  const checkoutId = callback?.CheckoutRequestID;
  if (typeof checkoutId !== "string") throw badRequest("This is not an M-Pesa callback");
  if (await alreadyHandled(db, "MPESA", checkoutId)) return { handled: false, duplicate: true };
  const request = await db.paymentRequest.findUnique({ where: { provider_providerRef: { provider: "MPESA", providerRef: checkoutId } } });
  if (!request) return { handled: false };
  const item = (name: string) => callback?.CallbackMetadata?.Item?.find((entry) => entry.Name === name)?.Value;
  const receipt = item("MpesaReceiptNumber");
  const amount = item("Amount");
  const confirmation = await confirmMpesa(request, http, { receipt: typeof receipt === "string" ? receipt : null, amount: amount === undefined ? null : String(amount) });
  await settle(db, request, confirmation);
  if (confirmation.outcome !== "pending") await logEvent(db, "MPESA", checkoutId);
  return { handled: confirmation.outcome !== "pending" };
}


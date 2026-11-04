import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@services/errors";
import { getInvoice, listAccounts, listTaxRates } from "@services/finance";
import { listPaymentRequests } from "@services/payment-gateways";
import { hasPermission } from "@services/rbac";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, formatRate, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { InvoiceDialog, PostButton, ReasonAction, RecordPayment, RequestPayment } from "../../finance-forms";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("finance.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const raw = await getInvoice(db, id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const invoice = toClient(raw);
  const canWrite = hasPermission(user, "finance.write");
  const money = (amount: string) => formatMoney(amount, invoice.currency);
  const receivable = invoice.status === "ISSUED" || invoice.status === "PARTIALLY_PAID";
  const [accounts, taxRates] = canWrite ? await Promise.all([listAccounts(db, { activeOnly: true }), listTaxRates(db)]) : [[], []];
  const paymentRequests = toClient(await listPaymentRequests(db, invoice.id));
  const activePayments = invoice.payments.filter((payment) => !payment.reversedAt).length;
  const editItems = invoice.items.map((item) => ({
    description: item.description, quantity: item.quantity, unitPrice: item.unitPrice, discount: item.discount,
    // The line stores the rate, not the code, so find the active code with the same rate.
    taxCode: taxRates.find((rate) => rate.active && rate.rate.toString() === String(Number(item.taxRate)))?.code ?? taxRates[0]?.code ?? "",
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">{invoice.number} <Badge variant={invoice.status === "VOID" ? "destructive" : invoice.status === "PAID" || invoice.status === "ISSUED" ? "default" : "outline"}>{titleCase(invoice.status)}</Badge></h2>
          <p className="text-sm text-muted-foreground">
            <Link href={`/crm/organisations/${invoice.organisation.id}`} className="underline-offset-2 hover:underline">{invoice.organisation.name}</Link>
            {invoice.issuedAt && ` · Issued ${formatDate(invoice.issuedAt)}`}
            {invoice.dueAt && ` · Due ${formatDate(invoice.dueAt)}`}
          </p>
          {invoice.voidReason && <p className="text-sm">Voided: {invoice.voidReason}</p>}
          {invoice.exchangeRate && invoice.currency !== "KES" && <p className="text-sm text-muted-foreground">Issued at {invoice.exchangeRate} KES per {invoice.currency}.</p>}
          {invoice.journalEntryId && <p className="text-sm"><Link href={`/finance/journals/${invoice.journalEntryId}`} className="underline">View ledger entry</Link></p>}
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-start gap-2">
            {invoice.status === "DRAFT" && <InvoiceDialog taxRates={taxRates.filter((t) => t.active).map((t) => ({ code: t.code, name: t.name }))} invoice={{ id: invoice.id, dueAt: invoice.dueAt, items: editItems }} />}
            {invoice.status === "DRAFT" && <PostButton url={`/api/v1/invoices/${invoice.id}/submit`} label="Submit for approval" />}
            {receivable && <RecordPayment invoiceId={invoice.id} balance={invoice.balance} currency={invoice.currency} bankAccounts={accounts.filter((a) => a.isCash).map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))} />}
            {receivable && canWrite && <RequestPayment invoiceId={invoice.id} balance={invoice.balance} currency={invoice.currency} bankAccounts={accounts.filter((a) => a.isCash).map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))} />}
            {(invoice.status === "DRAFT" || (invoice.status === "ISSUED" && activePayments === 0)) && (
              <ReasonAction label="Void" title={`Void ${invoice.number}`} description="The number stays used. An issued invoice is reversed in the ledger." url={`/api/v1/invoices/${invoice.id}/void`} />
            )}
          </div>
        )}
      </div>
      {invoice.status === "PENDING_APPROVAL" && <p className="rounded-md border bg-accent p-3 text-sm text-accent-foreground">Waiting for approval. It is posted to the ledger when approved.</p>}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Description</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Unit price</TableHead><TableHead className="text-right">Discount</TableHead><TableHead className="text-right">Tax rate</TableHead></TableRow></TableHeader>
          <TableBody>
            {invoice.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>{item.description}</TableCell>
                <TableCell className="text-right">{item.quantity}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{money(item.unitPrice)}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{money(item.discount)}</TableCell>
                <TableCell className="text-right">{formatRate(item.taxRate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Outside the table, which scrolls sideways on a phone: the balance must always be visible. */}
      <dl className="ml-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 rounded-lg border bg-card p-4 text-sm">
        <dt className="text-muted-foreground">Subtotal</dt><dd className="text-right">{money(invoice.subtotal)}</dd>
        <dt className="text-muted-foreground">Tax</dt><dd className="text-right">{money(invoice.tax)}</dd>
        <dt className="text-muted-foreground">Total</dt><dd className="text-right" data-testid="invoice-total">{money(invoice.total)}</dd>
        <dt className="text-muted-foreground">Paid</dt><dd className="text-right">{money(invoice.paid)}</dd>
        <dt className="border-t pt-1.5 font-semibold">Balance</dt><dd className="border-t pt-1.5 text-right font-semibold" data-testid="invoice-balance">{money(invoice.balance)}</dd>
      </dl>

      <Card>
        <CardHeader><CardTitle>Payments</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">
            {invoice.payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="payment-row">
                <span>
                  <span className="font-medium">{money(payment.amount)}</span> on {formatDate(payment.date)} · {payment.providerRef}
                  {payment.bankAccount && <span className="text-muted-foreground"> · {payment.bankAccount.name}</span>}
                  {payment.reversedAt && <Badge variant="destructive" className="ml-2">Reversed</Badge>}
                </span>
                {canWrite && !payment.reversedAt && <ReasonAction label="Reverse" title="Reverse payment" description="Posts a reversal and restores the invoice balance." url={`/api/v1/payments/${payment.id}/reverse`} />}
              </li>
            ))}
            {invoice.payments.length === 0 && <li className="py-2 text-muted-foreground">No payments yet.</li>}
          </ul>
        </CardContent>
      </Card>
      {paymentRequests.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Payment requests</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {paymentRequests.map((request) => (
                <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="payment-request" data-status={request.status}>
                  <span>
                    <span className="font-medium">{money(request.amount)}</span> by {request.provider === "MPESA" ? "M-Pesa" : "Paystack"} on {formatDate(request.createdAt)}
                    <Badge variant={request.status === "FAILED" || request.status === "NEEDS_REVIEW" ? "destructive" : request.status === "SUCCEEDED" ? "secondary" : "outline"} className="ml-2">{titleCase(request.status)}</Badge>
                    {request.failureReason && <span className="block text-xs text-muted-foreground">{request.failureReason}</span>}
                  </span>
                  <span className="flex items-center gap-2">
                    {request.status === "PENDING" && request.paymentUrl && <a href={request.paymentUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">Payment link</a>}
                    {canWrite && request.status === "PENDING" && <PostButton url={`/api/v1/payment-requests/${request.id}/check`} label="Check status" />}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

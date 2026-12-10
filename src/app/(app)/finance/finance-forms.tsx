"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/forms";
import { FormDialog, FormFields, type FieldDef } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, fieldErrors } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

type Option = { value: string; label: string };

const today = () => new Date().toISOString().slice(0, 10);
const kesFirst = (codes: string[]) => [...codes].sort((a, b) => (a === "KES" ? -1 : b === "KES" ? 1 : a.localeCompare(b))).map((code) => ({ value: code, label: code }));
const selectLook = "h-9 w-full rounded-md border border-input bg-transparent px-1.5 text-base sm:text-sm";

function useFormState() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError(null);
    setDetails([]);
    try {
      await action();
      setOpen(false);
      after?.();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      const fromApi = err instanceof ApiError ? (err.details as { errors?: string[] } | undefined)?.errors ?? [] : [];
      setDetails([...fieldErrors(err), ...fromApi]);
    } finally {
      setBusy(false);
    }
  }
  return { open, setOpen, error, details, busy, run };
}

function Problems({ error, details }: { error: string | null; details: string[] }) {
  return (
    <>
      {error && <Alert>{error}</Alert>}
      {details.length > 0 && <ul className="list-disc pl-5 text-sm text-destructive">{details.map((line) => <li key={line}>{line}</li>)}</ul>}
    </>
  );
}

/** A button that needs a reason, such as voiding or reversing. Asks first because it posts to the ledger. */
export function ReasonAction({ label, title, description, url }: { label: string; title: string; description?: string; url: string }) {
  return (
    <FormDialog
      trigger={label}
      triggerVariant="outline"
      title={title}
      description={description}
      submitLabel={label}
      fields={[{ name: "reason", label: "Reason", required: true }, { name: "date", label: "Ledger date", type: "date", required: true, defaultValue: today(), hint: "Must be in an open period." }]}
      onSubmit={(values) => api(url, { method: "POST", body: values })}
    />
  );
}

export function PostButton({ url, method = "POST", label, confirm, variant = "default" }: { url: string; method?: string; label: string; confirm?: string; variant?: "default" | "outline" | "ghost" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        variant={variant}
        size="sm"
        disabled={busy}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true);
          setError(null);
          try {
            await api(url, { method });
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Something went wrong");
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </Button>
      {error && <span role="alert" className="max-w-sm text-xs text-destructive">{error}</span>}
    </span>
  );
}

// ---- Journals --------------------------------------------------------------------------------------------------

type JournalLineState = { key: number; accountId: string; debit: string; credit: string; memo: string };
type JournalInitial = { id: string; date: string; description: string; lines: { accountId: string; debit: string; credit: string; memo: string | null }[] };

export function JournalDialog({ accounts, journal }: { accounts: Option[]; journal?: JournalInitial }) {
  const prefix = useId();
  const state = useFormState();
  const start = (): JournalLineState[] => journal
    ? journal.lines.map((line, key) => ({ key, accountId: line.accountId, debit: line.debit === "0" || line.debit === "0.00" ? "" : line.debit, credit: line.credit === "0" || line.credit === "0.00" ? "" : line.credit, memo: line.memo ?? "" }))
    : [0, 1].map((key) => ({ key, accountId: accounts[0]?.value ?? "", debit: "", credit: "", memo: "" }));
  const [lines, setLines] = useState<JournalLineState[]>(start);
  const change = (key: number, field: keyof JournalLineState, value: string) => setLines((all) => all.map((line) => (line.key === key ? { ...line, [field]: value } : line)));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const body = { date: form.date, description: form.description, lines: lines.map(({ accountId, debit, credit, memo }) => ({ accountId, debit: debit || "0", credit: credit || "0", memo })) };
    return state.run(() => (journal ? api(`/api/v1/journals/${journal.id}`, { method: "PUT", body }) : api("/api/v1/journals", { method: "POST", body })), () => { if (!journal) setLines(start()); });
  }

  return (
    <Dialog open={state.open} onOpenChange={state.setOpen}>
      <DialogTrigger asChild><Button variant={journal ? "outline" : "default"} size={journal ? "sm" : "default"}>{journal ? "Edit" : "New journal"}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{journal ? "Edit draft journal" : "New journal"}</DialogTitle>
          <DialogDescription>Saved as a draft in KES. It must balance before it can be posted, and cannot be changed after that.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Problems error={state.error} details={state.details} />
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <FormFields fields={[
              { name: "date", label: "Date", type: "date", required: true, defaultValue: journal ? formatDate(journal.date) : today() },
              { name: "description", label: "Description", required: true, defaultValue: journal?.description },
            ]} />
          </div>
          {lines.map((line, index) => (
            <fieldset key={line.key} aria-label={`Line ${index + 1}`} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_7rem_7rem_auto]">
              <div className="space-y-1">
                <Label htmlFor={`${prefix}-a${line.key}`}>Account</Label>
                <select id={`${prefix}-a${line.key}`} value={line.accountId} onChange={(e) => change(line.key, "accountId", e.target.value)} className={selectLook}>
                  {accounts.map((account) => <option key={account.value} value={account.value}>{account.label}</option>)}
                </select>
              </div>
              <div className="space-y-1"><Label htmlFor={`${prefix}-d${line.key}`}>Debit</Label><Input id={`${prefix}-d${line.key}`} type="number" min="0" step="0.01" value={line.debit} onChange={(e) => change(line.key, "debit", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor={`${prefix}-c${line.key}`}>Credit</Label><Input id={`${prefix}-c${line.key}`} type="number" min="0" step="0.01" value={line.credit} onChange={(e) => change(line.key, "credit", e.target.value)} /></div>
              <div className="flex items-end"><Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${index + 1}`} disabled={lines.length <= 2} onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}><Trash2 /></Button></div>
            </fieldset>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setLines((all) => [...all, { key: Math.max(...all.map((l) => l.key)) + 1, accountId: accounts[0]?.value ?? "", debit: "", credit: "", memo: "" }])}><Plus /> Add line</Button>
          <DialogFooter><Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Save draft"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Invoices --------------------------------------------------------------------------------------------------

type InvoiceLineState = { key: number; description: string; quantity: string; unitPrice: string; discount: string; taxCode: string };
type InvoiceInitial = { id: string; dueAt: string | null; items: { description: string; quantity: string; unitPrice: string; discount: string; taxCode: string }[] };

export function InvoiceDialog({ organisations, currencies, taxRates, invoice, projects = [] }: { organisations?: Option[]; currencies?: string[]; taxRates: { code: string; name: string }[]; invoice?: InvoiceInitial; projects?: Option[] }) {
  const prefix = useId();
  const state = useFormState();
  const blank = { description: "", quantity: "1", unitPrice: "", discount: "", taxCode: taxRates[0]?.code ?? "" };
  const start = (): InvoiceLineState[] => invoice
    ? invoice.items.map((item, key) => ({ key, ...item, quantity: String(Number(item.quantity)), discount: item.discount === "0" || item.discount === "0.00" ? "" : item.discount }))
    : [{ key: 0, ...blank }];
  const [lines, setLines] = useState<InvoiceLineState[]>(start);
  const change = (key: number, field: keyof InvoiceLineState, value: string) => setLines((all) => all.map((line) => (line.key === key ? { ...line, [field]: value } : line)));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const items = lines.map(({ description, quantity, unitPrice, discount, taxCode }) => ({ description, quantity, unitPrice, discount, taxCode }));
    return state.run(
      () => (invoice
        ? api(`/api/v1/invoices/${invoice.id}`, { method: "PUT", body: { dueAt: form.dueAt, items } })
        : api("/api/v1/invoices", { method: "POST", body: { organisationId: form.organisationId, projectId: form.projectId, currency: form.currency, dueAt: form.dueAt, items } })),
      () => { if (!invoice) setLines([{ key: 0, ...blank }]); },
    );
  }

  return (
    <Dialog open={state.open} onOpenChange={state.setOpen}>
      <DialogTrigger asChild><Button variant={invoice ? "outline" : "default"}>{invoice ? "Edit" : "New invoice"}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{invoice ? "Edit draft invoice" : "New invoice"}</DialogTitle>
          <DialogDescription>Saved as a draft. Totals are calculated on the server, and someone else must approve it before it is issued and posted.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Problems error={state.error} details={state.details} />
          <div className="grid gap-3 sm:grid-cols-3">
            <FormFields fields={[
              ...(invoice ? [] : [
                { name: "organisationId", label: "Organisation", type: "select" as const, required: true, options: organisations },
                { name: "currency", label: "Currency", type: "select" as const, required: true, options: kesFirst(currencies ?? []) },
                ...(projects.length > 0 ? [{ name: "projectId", label: "Project", type: "select" as const, options: projects }] : []),
              ]),
              { name: "dueAt", label: "Due date", type: "date", defaultValue: invoice ? formatDate(invoice.dueAt) : undefined, hint: "Blank uses the payment terms in Settings." },
            ]} />
          </div>
          {lines.map((line, index) => (
            <fieldset key={line.key} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_5rem_7rem_6rem_7rem_auto]" aria-label={`Line ${index + 1}`}>
              <div className="space-y-1"><Label htmlFor={`${prefix}-d${line.key}`}>Description</Label><Input id={`${prefix}-d${line.key}`} required value={line.description} onChange={(e) => change(line.key, "description", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor={`${prefix}-q${line.key}`}>Qty</Label><Input id={`${prefix}-q${line.key}`} required type="number" min="0" step="0.0001" value={line.quantity} onChange={(e) => change(line.key, "quantity", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor={`${prefix}-p${line.key}`}>Unit price</Label><Input id={`${prefix}-p${line.key}`} required type="number" min="0" step="0.01" value={line.unitPrice} onChange={(e) => change(line.key, "unitPrice", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor={`${prefix}-x${line.key}`}>Discount</Label><Input id={`${prefix}-x${line.key}`} type="number" min="0" step="0.01" value={line.discount} onChange={(e) => change(line.key, "discount", e.target.value)} /></div>
              <div className="space-y-1">
                <Label htmlFor={`${prefix}-t${line.key}`}>Tax</Label>
                <select id={`${prefix}-t${line.key}`} value={line.taxCode} onChange={(e) => change(line.key, "taxCode", e.target.value)} className={selectLook}>
                  {taxRates.map((rate) => <option key={rate.code} value={rate.code}>{rate.name}</option>)}
                </select>
              </div>
              <div className="flex items-end"><Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${index + 1}`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}><Trash2 /></Button></div>
            </fieldset>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setLines((all) => [...all, { key: Math.max(...all.map((l) => l.key)) + 1, ...blank }])}><Plus /> Add line</Button>
          <DialogFooter><Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Save draft"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RecordPayment({ invoiceId, balance, currency, bankAccounts }: { invoiceId: string; balance: string; currency: string; bankAccounts: Option[] }) {
  return (
    <FormDialog
      trigger="Record payment"
      title="Record payment"
      description={`${currency} ${balance} is still owed. Posts to the ledger straight away.`}
      submitLabel="Record payment"
      fields={[
        { name: "amount", label: `Amount in ${currency}`, type: "number", required: true, min: "0", step: "0.01", defaultValue: balance },
        { name: "date", label: "Date received", type: "date", required: true, defaultValue: today() },
        { name: "bankAccountId", label: "Paid into", type: "select", required: true, options: bankAccounts },
        { name: "providerRef", label: "Reference", hint: "Bank or M-Pesa reference. Generated if blank." },
        { name: "notes", label: "Notes" },
      ]}
      onSubmit={(values) => api("/api/v1/payments", { method: "POST", body: { ...values, invoiceId } })}
    />
  );
}

export function RequestPayment({ invoiceId, balance, currency, bankAccounts }: { invoiceId: string; balance: string; currency: string; bankAccounts: { value: string; label: string }[] }) {
  return (
    <>
      <FormDialog
        trigger="Paystack link"
        title="Create a Paystack payment link"
        description="The invoice is only marked paid after Paystack confirms the payment."
        submitLabel="Create link"
        fields={[
          { name: "email", label: "Customer email", type: "email", required: true },
          { name: "amount", label: `Amount in ${currency}`, type: "number", required: true, min: "0", step: "0.01", defaultValue: balance },
          { name: "bankAccountId", label: "Settles into", type: "select", required: true, options: bankAccounts },
        ]}
        onSubmit={(values) => api(`/api/v1/invoices/${invoiceId}/payment-requests`, { method: "POST", body: { ...values, provider: "PAYSTACK" } })}
      />
      <FormDialog
        trigger="M-Pesa prompt"
        title="Send an M-Pesa prompt"
        description="The customer gets a prompt on their phone. M-Pesa takes whole shillings, in KES only."
        submitLabel="Send prompt"
        fields={[
          { name: "phone", label: "Customer phone", required: true, hint: "Such as 0712345678" },
          { name: "amount", label: "Amount in KES", type: "number", required: true, min: "0", step: "1", defaultValue: balance },
          { name: "bankAccountId", label: "Settles into", type: "select", required: true, options: bankAccounts },
        ]}
        onSubmit={(values) => api(`/api/v1/invoices/${invoiceId}/payment-requests`, { method: "POST", body: { ...values, provider: "MPESA" } })}
      />
    </>
  );
}

// ---- Expenses and vendors --------------------------------------------------------------------------------------

export function NewExpense({ accounts, bankAccounts, vendors, taxRates, currencies, projects = [], campaigns = [] }: { accounts: Option[]; bankAccounts: Option[]; vendors: Option[]; taxRates: { code: string; name: string }[]; currencies: string[]; projects?: Option[]; campaigns?: Option[] }) {
  return (
    <FormDialog
      trigger="New expense"
      title="New expense"
      description="Posts to the ledger straight away. Void it to undo it."
      submitLabel="Record expense"
      fields={[
        { name: "description", label: "Description", required: true },
        { name: "accountId", label: "Expense account", type: "select", required: true, options: accounts },
        { name: "amount", label: "Amount, excluding tax", type: "number", required: true, min: "0", step: "0.01" },
        { name: "currency", label: "Currency", type: "select", required: true, options: kesFirst(currencies) },
        { name: "taxCode", label: "Tax", type: "select", required: true, options: taxRates.map((rate) => ({ value: rate.code, label: rate.name })) },
        { name: "date", label: "Date", type: "date", required: true, defaultValue: today() },
        { name: "vendorId", label: "Vendor", type: "select", options: vendors },
        { name: "paidFromAccountId", label: "Paid from", type: "select", options: bankAccounts, blank: "Not paid yet (accounts payable)" },
        ...(projects.length > 0 ? [{ name: "projectId", label: "Project", type: "select" as const, options: projects }] : []),
        ...(campaigns.length > 0 ? [{ name: "campaignId", label: "Campaign", type: "select" as const, options: campaigns }] : []),
      ]}
      onSubmit={(values) => api("/api/v1/expenses", { method: "POST", body: values })}
    />
  );
}

export function PayExpense({ id, bankAccounts }: { id: string; bankAccounts: Option[] }) {
  return (
    <FormDialog
      trigger="Pay"
      triggerVariant="outline"
      title="Pay expense"
      submitLabel="Record payment"
      fields={[
        { name: "date", label: "Date paid", type: "date", required: true, defaultValue: today() },
        { name: "paidFromAccountId", label: "Paid from", type: "select", required: true, options: bankAccounts },
      ]}
      onSubmit={(values) => api(`/api/v1/expenses/${id}/pay`, { method: "POST", body: values })}
    />
  );
}

export function VendorDialog({ vendor }: { vendor?: { id: string; name: string; email: string | null; phone: string | null; taxPin: string | null; notes: string | null } }) {
  const fields: FieldDef[] = [
    { name: "name", label: "Name", required: true, defaultValue: vendor?.name },
    { name: "email", label: "Email", type: "email", defaultValue: vendor?.email },
    { name: "phone", label: "Phone", type: "tel", defaultValue: vendor?.phone },
    { name: "taxPin", label: "KRA PIN", defaultValue: vendor?.taxPin },
    { name: "notes", label: "Notes", type: "textarea", defaultValue: vendor?.notes },
  ];
  return (
    <FormDialog
      trigger={vendor ? "Edit" : "New vendor"}
      triggerVariant={vendor ? "outline" : "default"}
      title={vendor ? `Edit ${vendor.name}` : "New vendor"}
      fields={fields}
      onSubmit={(values) => (vendor ? api(`/api/v1/vendors/${vendor.id}`, { method: "PATCH", body: values }) : api("/api/v1/vendors", { method: "POST", body: values }))}
    />
  );
}

// ---- Accounts --------------------------------------------------------------------------------------------------

const CASH_FLOW = [{ value: "OPERATING", label: "Operating" }, { value: "INVESTING", label: "Investing" }, { value: "FINANCING", label: "Financing" }];

export function NewAccount() {
  return (
    <FormDialog
      trigger="New account"
      title="New account"
      description="The code and type cannot change later, because that would restate every report."
      submitLabel="Create account"
      fields={[
        { name: "code", label: "Code", required: true, placeholder: "5900" },
        { name: "name", label: "Name", required: true },
        { name: "type", label: "Type", type: "select", required: true, options: ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"].map((value) => ({ value, label: value[0] + value.slice(1).toLowerCase() })) },
        { name: "isCash", label: "Is this a cash or bank account?", type: "select", required: true, options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }] },
        { name: "cashFlowCategory", label: "Cash flow category", type: "select", required: true, options: CASH_FLOW },
      ]}
      onSubmit={(values) => api("/api/v1/accounts", { method: "POST", body: { ...values, isCash: values.isCash === "yes" } })}
    />
  );
}

export function ToggleAccount({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        variant="ghost"
        size="sm"
        onClick={async () => {
          setError(null);
          try {
            await api(`/api/v1/accounts/${id}`, { method: "PATCH", body: { active: !active } });
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not update");
          }
        }}
      >
        {active ? "Deactivate" : "Activate"}
      </Button>
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

// ---- Bank ------------------------------------------------------------------------------------------------------

export function ImportStatement({ accountId }: { accountId: string }) {
  const state = useFormState();
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <Dialog open={state.open} onOpenChange={state.setOpen}>
      <DialogTrigger asChild><Button>Import statement</Button></DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import bank statement</DialogTitle>
          <DialogDescription>A CSV with these columns: date, description, amount, reference. Money in is positive and money out is negative. Rows already imported are skipped.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            return state.run(async () => {
              const imported = await api<{ imported: number; skipped: number }>("/api/v1/bank/statements", { method: "POST", body: { accountId, csv } });
              setResult(`Imported ${imported.imported} rows. Skipped ${imported.skipped} already imported.`);
            }, () => setCsv(""));
          }}
        >
          <Problems error={state.error} details={state.details} />
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-file`}>CSV file</Label>
            <Input
              id={`${id}-file`}
              ref={file}
              type="file"
              accept=".csv,text/csv"
              onChange={async (event) => {
                const chosen = event.target.files?.[0];
                if (chosen) setCsv(chosen.size > 1_000_000 ? "" : await chosen.text());
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-csv`}>Or paste it here</Label>
            <Textarea id={`${id}-csv`} rows={6} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="2026-11-30,Payment from client,1160.00,REF123" />
          </div>
          <DialogFooter><Button type="submit" disabled={state.busy || !csv.trim()}>{state.busy ? "Importing..." : "Import"}</Button></DialogFooter>
        </form>
      </DialogContent>
      {result && <p role="status" className="text-sm text-muted-foreground">{result}</p>}
    </Dialog>
  );
}

export function MatchLine({ statementLineId, candidates }: { statementLineId: string; candidates: Option[] }) {
  const router = useRouter();
  const [choice, setChoice] = useState(candidates[0]?.value ?? "");
  const [error, setError] = useState<string | null>(null);
  if (candidates.length === 0) return <span className="text-xs text-muted-foreground">No journal with this amount</span>;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select aria-label="Journal to match" value={choice} onChange={(e) => setChoice(e.target.value)} className="h-9 max-w-56 rounded-md border border-input bg-transparent px-1.5 text-base sm:h-8 sm:text-xs">
        {candidates.map((candidate) => <option key={candidate.value} value={candidate.value}>{candidate.label}</option>)}
      </select>
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          setError(null);
          try {
            await api("/api/v1/bank/matches", { method: "POST", body: { statementLineId, journalLineId: choice } });
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not match");
          }
        }}
      >
        Match
      </Button>
      {error && <span role="alert" className="w-full text-xs text-destructive">{error}</span>}
    </div>
  );
}

// ---- Budgets ---------------------------------------------------------------------------------------------------

export function NewBudget({ accounts }: { accounts: Option[] }) {
  const state = useFormState();
  const year = new Date().getUTCFullYear();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const lines = accounts.map((account) => ({ accountId: account.value, amount: String(data.get(`amount-${account.value}`) ?? "") })).filter((line) => line.amount);
    return state.run(() => api("/api/v1/budgets", { method: "POST", body: { name: data.get("name"), periodStart: data.get("periodStart"), periodEnd: data.get("periodEnd"), lines } }));
  }
  const prefix = useId();
  return (
    <Dialog open={state.open} onOpenChange={state.setOpen}>
      <DialogTrigger asChild><Button>New budget</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New budget</DialogTitle>
          <DialogDescription>In KES. Fill in only the accounts you want to budget for.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Problems error={state.error} details={state.details} />
          <FormFields fields={[
            { name: "name", label: "Name", required: true, defaultValue: `${year} budget` },
            { name: "periodStart", label: "From", type: "date", required: true, defaultValue: `${year}-01-01` },
            { name: "periodEnd", label: "To", type: "date", required: true, defaultValue: `${year}-12-31` },
          ]} />
          {accounts.map((account) => (
            <div key={account.value} className="grid grid-cols-[1fr_8rem] items-center gap-2">
              <Label htmlFor={`${prefix}-${account.value}`} className="font-normal">{account.label}</Label>
              <Input id={`${prefix}-${account.value}`} name={`amount-${account.value}`} type="number" min="0" step="0.01" />
            </div>
          ))}
          <DialogFooter><Button type="submit" disabled={state.busy}>{state.busy ? "Saving..." : "Create budget"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Settings --------------------------------------------------------------------------------------------------

export function SetExchangeRate({ currencies }: { currencies: string[] }) {
  return (
    <FormDialog
      trigger="Set rate"
      title="Set exchange rate"
      description="KES for one unit, used from this date until a newer rate. Posted documents keep the rate they used."
      submitLabel="Save rate"
      fields={[
        { name: "currency", label: "Currency", type: "select", required: true, options: currencies.filter((code) => code !== "KES").map((code) => ({ value: code, label: code })) },
        { name: "effectiveDate", label: "From date", type: "date", required: true, defaultValue: today() },
        { name: "rate", label: "KES per unit", type: "number", required: true, min: "0", step: "0.00000001" },
      ]}
      onSubmit={(values) => api("/api/v1/exchange-rates", { method: "POST", body: values })}
    />
  );
}

export function NewTaxRate() {
  return (
    <FormDialog
      trigger="New tax rate"
      triggerVariant="outline"
      title="New tax rate"
      submitLabel="Create tax rate"
      fields={[
        { name: "code", label: "Code", required: true, placeholder: "VAT8" },
        { name: "name", label: "Name", required: true, placeholder: "VAT 8%" },
        { name: "rate", label: "Rate as a fraction", type: "number", required: true, min: "0", max: "1", step: "0.0001", hint: "0.16 means 16%." },
      ]}
      onSubmit={(values) => api("/api/v1/tax-rates", { method: "POST", body: values })}
    />
  );
}

export function EditTaxRate({ rate }: { rate: { code: string; name: string; rate: string } }) {
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="outline"
      title={`Edit ${rate.code}`}
      description="Existing documents keep the rate they were created with."
      fields={[
        { name: "name", label: "Name", required: true, defaultValue: rate.name },
        { name: "rate", label: "Rate as a fraction", type: "number", required: true, min: "0", max: "1", step: "0.0001", defaultValue: rate.rate },
      ]}
      onSubmit={(values) => api(`/api/v1/tax-rates/${rate.code}`, { method: "PATCH", body: values })}
    />
  );
}

export function SetCostRate({ users }: { users: Option[] }) {
  return (
    <FormDialog
      trigger="Set cost rate"
      triggerVariant="outline"
      title="Set hourly cost"
      description="What an hour of this person's time costs the company, used only for project profitability."
      submitLabel="Save rate"
      fields={[
        { name: "userId", label: "Person", type: "select", required: true, options: users },
        { name: "hourlyRate", label: "KES per hour", type: "number", required: true, min: "0", step: "0.01" },
        { name: "effectiveFrom", label: "From date", type: "date", required: true, defaultValue: today(), hint: "Applies to time logged on or after this date." },
      ]}
      onSubmit={(values) => api("/api/v1/cost-rates", { method: "POST", body: values })}
    />
  );
}

export function PaymentTerms({ days }: { days: number }) {
  return (
    <FormDialog
      trigger="Change"
      triggerVariant="outline"
      title="Payment terms"
      fields={[{ name: "paymentTermsDays", label: "Days until an invoice is due", type: "number", required: true, min: "0", max: "365", step: "1", defaultValue: days }]}
      onSubmit={(values) => api("/api/v1/finance/settings", { method: "PUT", body: values })}
    />
  );
}

export function PeriodLock({ id, locked }: { id: string; locked: boolean }) {
  if (locked) {
    return (
      <FormDialog
        trigger="Unlock"
        triggerVariant="outline"
        title="Unlock period"
        description="Reopens the period for posting. The reason goes in the audit log."
        submitLabel="Unlock"
        fields={[{ name: "reason", label: "Reason", required: true }]}
        onSubmit={(values) => api(`/api/v1/periods/${id}/lock`, { method: "POST", body: { locked: false, reason: values.reason } })}
      />
    );
  }
  return <LockButton id={id} />;
}

function LockButton({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          if (!window.confirm("Lock this period? Nothing can post to it until someone unlocks it.")) return;
          setError(null);
          try {
            await api(`/api/v1/periods/${id}/lock`, { method: "POST", body: { locked: true } });
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not lock");
          }
        }}
      >
        Lock
      </Button>
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

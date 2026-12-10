"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/forms";
import { FormDialog, FormFields } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, fieldErrors } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

type Option = { value: string; label: string };

const kesFirst = (codes: string[]) => [...codes].sort((a, b) => (a === "KES" ? -1 : b === "KES" ? 1 : a.localeCompare(b))).map((code) => ({ value: code, label: code }));

export function NewOpportunity({ organisations, currencies }: { organisations: Option[]; currencies: string[] }) {
  if (organisations.length === 0) {
    return <p className="text-sm text-muted-foreground">Create an organisation in CRM before adding a deal.</p>;
  }
  return (
    <FormDialog
      trigger="New deal"
      title="New deal"
      submitLabel="Create deal"
      fields={[
        { name: "organisationId", label: "Organisation", type: "select", required: true, options: organisations },
        { name: "title", label: "Title", required: true },
        { name: "value", label: "Value, excluding tax", type: "number", required: true, min: "0", step: "0.01" },
        { name: "currency", label: "Currency", type: "select", required: true, options: kesFirst(currencies) },
        { name: "expectedCloseDate", label: "Expected close date", type: "date" },
      ]}
      onSubmit={(values) => api("/api/v1/opportunities", { method: "POST", body: values })}
    />
  );
}

export function EditOpportunity({ deal, currencies }: { deal: { id: string; title: string; value: string; currency: string; probability: number; expectedCloseDate: string | null }; currencies: string[] }) {
  return (
    <FormDialog
      trigger="Edit"
      triggerVariant="outline"
      title={`Edit ${deal.title}`}
      fields={[
        { name: "title", label: "Title", required: true, defaultValue: deal.title },
        { name: "value", label: "Value, excluding tax", type: "number", required: true, min: "0", step: "0.01", defaultValue: deal.value },
        { name: "currency", label: "Currency", type: "select", required: true, defaultValue: deal.currency, options: kesFirst(currencies) },
        { name: "probability", label: "Probability %", type: "number", required: true, min: "0", max: "100", step: "1", defaultValue: deal.probability },
        { name: "expectedCloseDate", label: "Expected close date", type: "date", defaultValue: formatDate(deal.expectedCloseDate) },
      ]}
      onSubmit={(values) => api(`/api/v1/opportunities/${deal.id}`, { method: "PATCH", body: values })}
    />
  );
}

export function NewProposal({ opportunities, opportunityId }: { opportunities?: Option[]; opportunityId?: string }) {
  return (
    <FormDialog
      trigger="New proposal"
      title="New proposal"
      submitLabel="Create proposal"
      fields={[
        ...(opportunityId ? [] : [{ name: "opportunityId", label: "Deal", type: "select" as const, required: true, options: opportunities }]),
        { name: "title", label: "Title", required: true },
        { name: "content", label: "Content", type: "textarea", required: true },
      ]}
      onSubmit={(values) => api("/api/v1/proposals", { method: "POST", body: { ...values, ...(opportunityId ? { opportunityId } : {}) } })}
    />
  );
}

const NEXT_STATUS: Record<string, { status: string; label: string }[]> = {
  DRAFT: [{ status: "SENT", label: "Mark sent" }],
  SENT: [{ status: "ACCEPTED", label: "Accepted" }, { status: "REJECTED", label: "Rejected" }],
};

export function StatusButtons({ url, status, canDelete }: { url: string; status: string; canDelete?: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  async function run(init: { method: string; body?: unknown }) {
    setError(null);
    try {
      await api(url, init);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {NEXT_STATUS[status]?.map((next) => <Button key={next.status} variant="outline" size="sm" onClick={() => run({ method: "PATCH", body: { status: next.status } })}>{next.label}</Button>)}
      {canDelete && status === "DRAFT" && <Button variant="ghost" size="sm" onClick={() => run({ method: "DELETE" })}>Delete</Button>}
      {error && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
    </div>
  );
}

type Line = { key: number; description: string; quantity: string; unitPrice: string; discount: string; taxCode: string };

/** Totals shown here are not calculated: the server calculates them with Decimal when the quotation is saved. */
export function NewQuotation({ opportunities, opportunityId, currencies, taxRates }: {
  opportunities?: (Option & { currency: string })[]; opportunityId?: string; currencies: string[]; taxRates: { code: string; name: string }[];
}) {
  const router = useRouter();
  const prefix = useId();
  const blank = useMemo(() => ({ description: "", quantity: "1", unitPrice: "", discount: "", taxCode: taxRates[0]?.code ?? "" }), [taxRates]);
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([{ key: 0, ...blank }]);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const change = (key: number, field: keyof Line, value: string) => setLines((all) => all.map((line) => (line.key === key ? { ...line, [field]: value } : line)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError(null);
    setDetails([]);
    try {
      await api("/api/v1/quotations", {
        method: "POST",
        body: {
          opportunityId: opportunityId ?? form.opportunityId, currency: form.currency || undefined, validUntil: form.validUntil,
          items: lines.map(({ description, quantity, unitPrice, discount, taxCode }) => ({ description, quantity, unitPrice, discount: discount || undefined, taxCode })),
        },
      });
      setOpen(false);
      setLines([{ key: 0, ...blank }]);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the quotation");
      setDetails(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button>New quotation</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>New quotation</DialogTitle>
          <DialogDescription>Totals are calculated on the server when you save. Accepted quotations become the invoice lines when the deal is won.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          {error && <Alert>{error}</Alert>}
          {details.length > 0 && <ul className="list-disc pl-5 text-sm text-destructive">{details.map((line) => <li key={line}>{line}</li>)}</ul>}
          <div className="grid gap-3 sm:grid-cols-3">
            <FormFields fields={[
              ...(opportunityId ? [] : [{ name: "opportunityId", label: "Deal", type: "select" as const, required: true, options: opportunities }]),
              { name: "currency", label: "Currency", type: "select", blank: "Same as the deal", options: kesFirst(currencies) },
              { name: "validUntil", label: "Valid until", type: "date" },
            ]} />
          </div>
          <div className="space-y-3">
            {lines.map((line, index) => (
              <fieldset key={line.key} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_5rem_7rem_6rem_7rem_auto]" aria-label={`Line ${index + 1}`}>
                <div className="space-y-1"><Label htmlFor={`${prefix}-d${line.key}`}>Description</Label><Input id={`${prefix}-d${line.key}`} required value={line.description} onChange={(e) => change(line.key, "description", e.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor={`${prefix}-q${line.key}`}>Qty</Label><Input id={`${prefix}-q${line.key}`} required type="number" min="0" step="0.0001" value={line.quantity} onChange={(e) => change(line.key, "quantity", e.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor={`${prefix}-p${line.key}`}>Unit price</Label><Input id={`${prefix}-p${line.key}`} required type="number" min="0" step="0.01" value={line.unitPrice} onChange={(e) => change(line.key, "unitPrice", e.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor={`${prefix}-x${line.key}`}>Discount</Label><Input id={`${prefix}-x${line.key}`} type="number" min="0" step="0.01" value={line.discount} onChange={(e) => change(line.key, "discount", e.target.value)} /></div>
                <div className="space-y-1">
                  <Label htmlFor={`${prefix}-t${line.key}`}>Tax</Label>
                  <select id={`${prefix}-t${line.key}`} value={line.taxCode} onChange={(e) => change(line.key, "taxCode", e.target.value)} className="h-9 w-full rounded-md border border-input bg-transparent px-1.5 text-base sm:text-sm">
                    {taxRates.map((rate) => <option key={rate.code} value={rate.code}>{rate.name}</option>)}
                  </select>
                </div>
                <div className="flex items-end">
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${index + 1}`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}><Trash2 /></Button>
                </div>
              </fieldset>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setLines((all) => [...all, { key: Math.max(...all.map((l) => l.key)) + 1, ...blank }])}><Plus /> Add line</Button>
          </div>
          <DialogFooter><Button type="submit" disabled={busy}>{busy ? "Saving..." : "Create quotation"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewTarget({ currencies }: { currencies: string[] }) {
  return (
    <FormDialog
      trigger="New target"
      title="New company target"
      submitLabel="Create target"
      fields={[
        { name: "name", label: "Name", required: true, placeholder: "Q4 revenue" },
        { name: "periodStart", label: "From", type: "date", required: true },
        { name: "periodEnd", label: "To", type: "date", required: true },
        { name: "amount", label: "Amount", type: "number", required: true, min: "0", step: "0.01" },
        { name: "currency", label: "Currency", type: "select", required: true, options: kesFirst(currencies) },
      ]}
      onSubmit={(values) => api("/api/v1/sales/targets", { method: "POST", body: values })}
    />
  );
}

export function DeleteTarget({ id }: { id: string }) {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        await api(`/api/v1/sales/targets/${id}`, { method: "DELETE" });
        router.refresh();
      }}
    >
      Delete
    </Button>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, fieldErrors } from "@/lib/client/api";

type Field = { name: string; label: string; secret: boolean; required: boolean; set: boolean; source: "app" | "environment" | null; value?: string; placeholder?: string };

/**
 * Secret values are write-only: the box starts empty, leaving it empty keeps what is saved, and "Remove" clears a value
 * saved here so the server environment applies again.
 */
export function IntegrationEditor({ name, fields }: { name: string; fields: Field[] }) {
  const router = useRouter();
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Set<string>>(new Set());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values: Record<string, string | null> = {};
    for (const field of fields) {
      const value = String(form.get(field.name) ?? "").trim();
      if (removing.has(field.name)) values[field.name] = null;
      else if (value && value !== field.value) values[field.name] = value;
    }
    if (Object.keys(values).length === 0) {
      setOpen(false);
      return;
    }
    setBusy(true);
    setError(null);
    setDetails([]);
    try {
      await api("/api/v1/integrations", { method: "PUT", body: values });
      setOpen(false);
      setRemoving(new Set());
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setDetails(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  }

  const toggleRemove = (fieldName: string) => setRemoving((current) => {
    const next = new Set(current);
    if (next.has(fieldName)) next.delete(fieldName);
    else next.add(fieldName);
    return next;
  });

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) { setError(null); setRemoving(new Set()); } }}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Edit</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>Saved encrypted. Keys are never shown again; leave a box empty to keep what is saved.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" autoComplete="off">
          {fields.map((field) => {
            const id = `${prefix}-${field.name}`;
            const marked = removing.has(field.name);
            return (
              <div key={field.name} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={id}>{field.label}{field.required ? "" : " (optional)"}</Label>
                  {field.source === "app" && (
                    <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => toggleRemove(field.name)}>{marked ? "Keep" : "Remove"}</Button>
                  )}
                </div>
                <Input
                  id={id} name={field.name} disabled={marked} type={field.secret ? "password" : "text"} autoComplete={field.secret ? "new-password" : "off"}
                  defaultValue={field.secret ? undefined : field.value}
                  placeholder={marked ? "Will be removed" : field.secret && field.set ? "Saved. Type to replace" : field.placeholder}
                />
                <p className="font-mono text-[11px] text-muted-foreground">
                  {field.name}{field.source === "environment" ? " · from the server environment" : field.source === "app" ? " · saved here" : ""}
                </p>
              </div>
            );
          })}
          {error && <Alert>{error}{details.length > 0 && <ul className="mt-1 list-disc pl-5">{details.map((d) => <li key={d}>{d}</li>)}</ul>}</Alert>}
          <DialogFooter><Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TestEmail() {
  const [state, setState] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    setState(null);
    try {
      const result = await api<{ sentTo: string }>("/api/v1/integrations/test-email", { method: "POST" });
      setState({ tone: "info", text: `Sent to ${result.sentTo}. Check the inbox and spam folder.` });
    } catch (err) {
      setState({ tone: "error", text: err instanceof Error ? err.message : "The test email could not be sent" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <Button variant="outline" size="sm" onClick={send} disabled={busy}>{busy ? "Sending..." : "Send test email"}</Button>
      {state && <Alert tone={state.tone}>{state.text}</Alert>}
    </div>
  );
}

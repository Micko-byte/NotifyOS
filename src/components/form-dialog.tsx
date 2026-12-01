"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, fieldErrors } from "@/lib/client/api";

export type FieldDef = {
  name: string;
  label: string;
  type?: "text" | "email" | "tel" | "date" | "number" | "textarea" | "select";
  required?: boolean;
  defaultValue?: string | number | null;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  /** Text shown for the blank choice of an optional select. */
  blank?: string;
  step?: string;
  min?: string;
  max?: string;
};

type Match = { type: string; name: string; detail?: string | null; reason: string };

const selectLook = "h-9 w-full rounded-md border border-input bg-transparent px-2.5 text-base sm:text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

export function FormFields({ fields }: { fields: FieldDef[] }) {
  const prefix = useId();
  return (
    <>
      {fields.map((field) => {
        const id = `${prefix}-${field.name}`;
        const common = { id, name: field.name, required: field.required, defaultValue: field.defaultValue ?? undefined };
        return (
          <div key={field.name} className="space-y-1.5">
            <Label htmlFor={id}>{field.label}{field.required ? "" : " (optional)"}</Label>
            {field.type === "textarea" ? <Textarea {...common} placeholder={field.placeholder} />
              : field.type === "select" ? (
                <select {...common} className={selectLook}>
                  {!field.required && <option value="">{field.blank ?? "None"}</option>}
                  {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              ) : <Input {...common} type={field.type ?? "text"} placeholder={field.placeholder} step={field.step} min={field.min} max={field.max} />}
            {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
          </div>
        );
      })}
    </>
  );
}

/**
 * A dialog form that posts to the API and refreshes the page. If the server reports a likely duplicate, it shows the
 * matches and lets the person go back or deliberately create the record anyway.
 */
export function FormDialog({ trigger, triggerVariant, title, description, fields, submitLabel, onSubmit, children }: {
  trigger: string;
  triggerVariant?: "default" | "outline" | "ghost" | "destructive";
  title: string;
  description?: string;
  fields: FieldDef[];
  submitLabel?: string;
  onSubmit: (values: Record<string, string>, allowDuplicate: boolean) => Promise<unknown>;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [values, setValues] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);

  function reset() {
    setError(null);
    setDetails([]);
    setMatches(null);
    setValues(null);
  }

  async function send(data: Record<string, string>, allowDuplicate: boolean) {
    setBusy(true);
    setError(null);
    setDetails([]);
    try {
      await onSubmit(data, allowDuplicate);
      setOpen(false);
      reset();
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "duplicate") {
        setValues(data);
        setMatches((err.details as { matches: Match[] }).matches);
      }
      setError(err instanceof Error ? err.message : "Something went wrong");
      setDetails(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return send(Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>, false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) reset(); }}>
      <DialogTrigger asChild><Button variant={triggerVariant}>{trigger}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {matches && values ? (
          <div className="space-y-3">
            <Alert>{error}</Alert>
            <ul className="divide-y rounded-md border text-sm">
              {matches.map((match, index) => (
                <li key={index} className="p-2">
                  <span className="font-medium">{match.name}</span>
                  <span className="block text-xs text-muted-foreground">{match.type} · {match.reason}{match.detail ? ` · ${match.detail}` : ""}</span>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="outline" onClick={reset}>Go back</Button>
              <Button disabled={busy} onClick={() => send(values, true)}>Create anyway</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            {error && <Alert>{error}</Alert>}
            {details.length > 0 && <ul className="list-disc pl-5 text-sm text-destructive">{details.map((line) => <li key={line}>{line}</li>)}</ul>}
            <FormFields fields={fields} />
            {children}
            <DialogFooter>
              <Button type="submit" disabled={busy}>{busy ? "Saving..." : submitLabel ?? "Save"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

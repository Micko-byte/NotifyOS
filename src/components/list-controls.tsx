import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** A plain GET form, so searches work without client code and the address can be shared. */
export function SearchForm({ q, placeholder, children }: { q?: string; placeholder: string; children?: ReactNode }) {
  return (
    <form className="flex max-w-md gap-2">
      <Input name="q" defaultValue={q} placeholder={placeholder} aria-label={placeholder} />
      {children}
      <Button type="submit" variant="outline">Search</Button>
    </form>
  );
}

export function Pager({ basePath, q, page, pageSize, total }: { basePath: string; q?: string; page: number; pageSize: number; total: number }) {
  if (total <= pageSize) return null;
  const link = (target: number) => `${basePath}?${new URLSearchParams({ ...(q ? { q } : {}), page: String(target) })}`;
  return (
    <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
      {page > 1 && <Button variant="outline" size="sm" asChild><Link href={link(page - 1)}>Previous</Link></Button>}
      <span>Page {page} of {Math.ceil(total / pageSize)}</span>
      {page * pageSize < total && <Button variant="outline" size="sm" asChild><Link href={link(page + 1)}>Next</Link></Button>}
    </div>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return <tr><td colSpan={colSpan} className="py-8 text-center text-sm text-muted-foreground">{children}</td></tr>;
}

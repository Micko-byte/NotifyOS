"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { api } from "@/lib/client/api";
import { NAV_ITEMS } from "@/lib/navigation";

type Result = { type: string; id: string; title: string; subtitle?: string; href: string };

export function GlobalSearch({ visibleKeys }: { visibleKeys: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const q = query.trim();
    setError(null);
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await api<Result[]>(`/api/v1/search?q=${encodeURIComponent(q)}`);
        if (!cancelled) setResults(found);
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setError(err instanceof Error ? err.message : "Search failed");
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  const modules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NAV_ITEMS.filter((item) => visibleKeys.includes(item.key) && (!q || item.label.toLowerCase().includes(q)));
  }, [query, visibleKeys]);

  function go(href: string) {
    setOpen(false);
    setQuery("");
    router.push(href);
  }

  return (
    <>
      <Button variant="outline" className="h-9 justify-start gap-2 text-muted-foreground sm:w-64" aria-label="Search" onClick={() => setOpen(true)}>
        <Search className="size-4" />
        <span className="hidden sm:inline">Search...</span>
        <kbd className="ml-auto hidden rounded border bg-muted px-1.5 text-[10px] sm:inline">Ctrl K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search Notify OS" description="Find modules and records you have access to" className="sm:max-w-xl">
        {/* Results are already filtered: modules below, records on the server. */}
        <Command shouldFilter={false}>
        <CommandInput placeholder="Search modules and records..." value={query} onValueChange={setQuery} />
        <CommandList>
          {error && <p role="alert" className="p-3 text-sm text-destructive">{error}</p>}
          {!error && !searching && modules.length === 0 && results.length === 0 && <CommandEmpty>Nothing found.</CommandEmpty>}
          {results.length > 0 && (
            <CommandGroup heading="Records">
              {results.map((result) => (
                <CommandItem key={`${result.type}:${result.id}`} value={`${result.type}:${result.id}`} onSelect={() => go(result.href)}>
                  <span className="truncate">{result.title}</span>
                  <span className="ml-auto truncate text-xs text-muted-foreground">{result.type}{result.subtitle && result.subtitle !== result.title ? ` · ${result.subtitle}` : ""}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {modules.length > 0 && (
            <CommandGroup heading="Modules">
              {modules.map((item) => (
                <CommandItem key={item.key} value={`module:${item.key}`} onSelect={() => go(item.href)}>
                  <item.icon />
                  <span>{item.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}

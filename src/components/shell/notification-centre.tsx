"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/client/api";

type Item = { id: string; title: string; body: string | null; href: string | null; readAt: string | null; createdAt: string };

export function NotificationCentre() {
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ items: Item[]; unread: number }>("/api/v1/notifications");
      setItems(data.items);
      setUnread(data.unread);
      setError(null);
    } catch {
      setError("Could not load notifications.");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 60000);
    return () => clearInterval(timer);
  }, [load]);

  async function markAllRead() {
    try {
      await api("/api/v1/notifications/read", { method: "POST", body: {} });
      await load();
    } catch {
      setError("Could not update notifications.");
    }
  }

  async function markRead(item: Item) {
    if (item.readAt) return;
    await api("/api/v1/notifications/read", { method: "POST", body: { ids: [item.id] } }).catch(() => {});
    await load();
  }

  return (
    <Popover onOpenChange={(open) => { if (open) void load(); }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}>
          <Bell className="size-5" />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium text-white">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between border-b p-3">
          <h2 className="text-sm font-semibold">Notifications</h2>
          {unread > 0 && <Button variant="ghost" size="sm" onClick={markAllRead}>Mark all read</Button>}
        </div>
        {error && <p role="alert" className="p-3 text-sm text-destructive">{error}</p>}
        {!error && items.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing yet.</p>}
        <ul className="max-h-96 divide-y overflow-y-auto">
          {items.map((item) => {
            const content = (
              <>
                <span className="flex items-start gap-2">
                  {!item.readAt && <span aria-label="Unread" className="mt-1.5 size-2 shrink-0 rounded-full bg-ring" />}
                  <span className="text-sm font-medium">{item.title}</span>
                </span>
                {item.body && <span className="mt-0.5 block text-xs text-muted-foreground">{item.body}</span>}
                <time className="mt-1 block text-xs text-muted-foreground" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
              </>
            );
            const look = "block w-full p-3 text-left hover:bg-muted";
            return (
              <li key={item.id}>
                {item.href
                  ? <Link href={item.href} className={look} onClick={() => markRead(item)}>{content}</Link>
                  : <button type="button" className={look} onClick={() => markRead(item)}>{content}</button>}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

import Link from "next/link";
import { calendarItems } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { cn } from "@/lib/utils";
import { NewEvent } from "./new-event";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireUser("tasks.read");
  const params = await searchParams;
  const now = new Date();
  const match = params.month?.match(/^(\d{4})-(\d{2})$/);
  const year = match ? Number(match[1]) : now.getUTCFullYear();
  const month = match && Number(match[2]) >= 1 && Number(match[2]) <= 12 ? Number(match[2]) - 1 : now.getUTCMonth();
  const first = new Date(Date.UTC(year, month, 1));
  const last = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999));
  const items = await calendarItems(db, user, { from: first, to: last });
  const canWrite = hasPermission(user, "tasks.write");
  const key = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const previous = key(new Date(Date.UTC(year, month - 1, 1)));
  const next = key(new Date(Date.UTC(year, month + 1, 1)));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = last.getUTCDate();
  const today = formatDate(now);
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, index) => index + 1)];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild><Link href={`/tasks/calendar?month=${previous}`}>Previous</Link></Button>
          <h2 className="min-w-40 text-center font-semibold" data-testid="calendar-month">{MONTHS[month]} {year}</h2>
          <Button variant="outline" size="sm" asChild><Link href={`/tasks/calendar?month=${next}`}>Next</Link></Button>
        </div>
        {canWrite && <NewEvent />}
      </div>

      <div className="hidden grid-cols-7 overflow-hidden rounded-lg border bg-card md:grid">
        {WEEKDAYS.map((day) => <div key={day} className="border-b bg-muted p-2 text-center text-xs font-medium text-muted-foreground">{day}</div>)}
        {cells.map((day, index) => {
          const date = day ? formatDate(new Date(Date.UTC(year, month, day))) : null;
          const dayItems = day ? items.filter((item) => formatDate(item.date) === date) : [];
          return (
            <div key={index} className={cn("min-h-24 border-r border-b p-1.5 text-xs", !day && "bg-muted/50", date === today && "bg-accent/40")} data-testid={date ? `day-${date}` : undefined}>
              {day && <p className="mb-1 font-medium">{day}</p>}
              <ul className="space-y-1">
                {dayItems.map((item) => (
                  <li key={item.key} className={cn("truncate rounded bg-muted px-1 py-0.5", item.done && "line-through opacity-60")} title={`${item.kind}: ${item.title}`}>
                    {item.href ? <Link href={item.href} className="hover:underline">{item.title}</Link> : item.title}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      <ul className="divide-y rounded-lg border bg-card text-sm" data-testid="calendar-list">
        {items.map((item) => (
          <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span>
              <span className="mr-2 text-muted-foreground">{formatDate(item.date)}</span>
              {item.href ? <Link href={item.href} className="font-medium underline-offset-2 hover:underline">{item.title}</Link> : <span className="font-medium">{item.title}</span>}
              <Badge variant="outline" className="ml-2">{item.kind}</Badge>
            </span>
            {item.kind === "Event" && canWrite && <ActionButton url={`/api/v1/calendar/events/${item.key.replace("event-", "")}`} method="DELETE" label="Delete" variant="ghost" confirm="Delete this event?" />}
          </li>
        ))}
        {items.length === 0 && <li className="p-6 text-center text-muted-foreground">Nothing scheduled this month.</li>}
      </ul>
    </div>
  );
}

import type { ReactNode } from "react";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function TasksLayout({ children }: { children: ReactNode }) {
  await requireUser("tasks.read");
  return (
    <section>
      <PageHeader title="Tasks & Calendar" description="Your work and schedule in one place." />
      <SectionNav label="Task sections" items={[{ href: "/tasks", label: "My tasks", exact: true }, { href: "/tasks/all", label: "All tasks" }, { href: "/tasks/calendar", label: "Calendar" }]} />
      {children}
    </section>
  );
}

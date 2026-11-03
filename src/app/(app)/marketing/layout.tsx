import type { ReactNode } from "react";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function MarketingLayout({ children }: { children: ReactNode }) {
  await requireUser("marketing.read");
  return (
    <section>
      <PageHeader title="Marketing" description="Plan campaigns and see what they actually returned." />
      <SectionNav label="Marketing sections" items={[{ href: "/marketing", label: "Campaigns", exact: true }, { href: "/marketing/content", label: "Content calendar" }]} />
      {children}
    </section>
  );
}

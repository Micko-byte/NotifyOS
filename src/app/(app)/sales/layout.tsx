import type { ReactNode } from "react";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function SalesLayout({ children }: { children: ReactNode }) {
  await requireUser("sales.read");
  return (
    <section>
      <PageHeader title="Sales" description="Move deals from first contact to signed work." />
      <SectionNav
        label="Sales sections"
        items={[
          { href: "/sales", label: "Pipeline", exact: true },
          { href: "/sales/proposals", label: "Proposals" },
          { href: "/sales/quotations", label: "Quotations" },
          { href: "/sales/forecast", label: "Forecast & targets" },
        ]}
      />
      {children}
    </section>
  );
}

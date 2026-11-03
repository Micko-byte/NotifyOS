import type { ReactNode } from "react";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function FinanceLayout({ children }: { children: ReactNode }) {
  await requireUser("finance.read");
  return (
    <section>
      <PageHeader title="Finance" description="Double-entry accounting in KES. Posted journals are never edited, only reversed." />
      <SectionNav
        label="Finance sections"
        items={[
          { href: "/finance", label: "Reports", exact: true },
          { href: "/finance/invoices", label: "Invoices" },
          { href: "/finance/payments", label: "Payments" },
          { href: "/finance/expenses", label: "Expenses" },
          { href: "/finance/vendors", label: "Vendors" },
          { href: "/finance/journals", label: "Journals" },
          { href: "/finance/accounts", label: "Accounts" },
          { href: "/finance/bank", label: "Bank" },
          { href: "/finance/budgets", label: "Budgets" },
          { href: "/finance/settings", label: "Settings" },
        ]}
      />
      {children}
    </section>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/auth";
import { Button } from "@/components/ui";
import { hasPermission } from "@services/rbac";
import { requireUser } from "@/lib/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return (
    <div className="min-h-screen">
      <header className="flex items-center gap-5 bg-brand px-6 py-3 text-white">
        <Link href="/" className="font-semibold">Notify OS</Link>
        <nav className="flex flex-1 gap-4 text-sm">
          <Link href="/account">Account</Link>
          {hasPermission(user, "users.manage") && <Link href="/admin/users">Users</Link>}
        </nav>
        <span className="text-sm text-accent">{user.email}</span>
        <form action={async () => { "use server"; await signOut({ redirectTo: "/login" }); }}>
          <Button variant="secondary" className="text-ink" type="submit">Sign out</Button>
        </form>
      </header>
      <main className="mx-auto max-w-5xl p-6">{children}</main>
    </div>
  );
}

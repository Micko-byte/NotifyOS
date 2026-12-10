import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { TopBar } from "@/components/shell/top-bar";
import { VoiceAssistant } from "@/components/shell/voice-assistant";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { visibleNavKeys } from "@/lib/navigation";
import { requireUser } from "@/lib/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const visibleKeys = visibleNavKeys(user);
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <AppSidebar visibleKeys={visibleKeys} />
      <SidebarInset className="min-w-0">
        <TopBar
          visibleKeys={visibleKeys}
          user={{ name: user.name, email: user.email, roles: user.roles.map((r) => r.name) }}
        />
        {/* SidebarInset is already the page's <main> landmark. */}
        {/* Extra bottom space on phones so the floating voice button never covers the last row of a page. */}
        <div className="mx-auto w-full max-w-6xl min-w-0 flex-1 p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:p-6">{children}</div>
      </SidebarInset>
      {visibleKeys.includes("ai") && <VoiceAssistant />}
    </SidebarProvider>
  );
}

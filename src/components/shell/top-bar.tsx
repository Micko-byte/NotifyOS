"use client";

import { usePathname } from "next/navigation";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { activeNavItem } from "@/lib/navigation";
import { AiPanel } from "./ai-panel";
import { GlobalSearch } from "./global-search";
import { NotificationCentre } from "./notification-centre";
import { UserMenu } from "./user-menu";

type Props = {
  visibleKeys: string[];
  openAiConfigured: boolean;
  user: { name: string | null; email: string; roles: string[] };
};

export function TopBar({ visibleKeys, openAiConfigured, user }: Props) {
  const pathname = usePathname();
  const title = pathname === "/account" ? "Account" : activeNavItem(pathname)?.label;
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-card px-3 sm:px-4">
      <SidebarTrigger aria-label="Toggle sidebar" />
      <span className="hidden truncate text-sm font-medium md:block">{title}</span>
      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        <GlobalSearch visibleKeys={visibleKeys} />
        <AiPanel openAiConfigured={openAiConfigured} />
        <NotificationCentre />
        <UserMenu {...user} />
      </div>
    </header>
  );
}

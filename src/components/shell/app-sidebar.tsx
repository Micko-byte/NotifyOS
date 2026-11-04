"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge,
  SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar";
import { activeNavItem, NAV_GROUPS, NAV_ITEMS } from "@/lib/navigation";

/** visibleKeys is computed on the server from the user's database roles. */
export function AppSidebar({ visibleKeys }: { visibleKeys: string[] }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const active = activeNavItem(pathname)?.key;
  const items = NAV_ITEMS.filter((item) => visibleKeys.includes(item.key));

  return (
    <Sidebar collapsible="icon" aria-label="Main navigation">
      <SidebarHeader className="border-b border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="Notify Labs" className="h-[68px] justify-center">
              <Link href="/" onClick={() => setOpenMobile(false)}>
                <Image
                  src="/notify-labs-logo.png"
                  width={204}
                  height={65}
                  alt="Notify Labs"
                  className="h-auto w-[204px] group-data-[collapsible=icon]:w-8"
                />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {NAV_GROUPS.map((group) => {
          const entries = items.filter((item) => item.group === group);
          if (entries.length === 0) return null;
          return (
            <SidebarGroup key={group}>
              <SidebarGroupLabel className="text-sidebar-foreground/60">{group}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {entries.map((item) => (
                    <SidebarMenuItem key={item.key}>
                      <SidebarMenuButton asChild isActive={active === item.key} tooltip={item.label}>
                        <Link href={item.href} onClick={() => setOpenMobile(false)}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {!item.built && <SidebarMenuBadge className="text-[10px] font-normal text-sidebar-foreground/60">Soon</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

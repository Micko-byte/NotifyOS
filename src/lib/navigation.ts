import {
  Bot, Briefcase, Building2, ClipboardList, FileText, FolderKanban, Handshake, Home, KeyRound, LayoutDashboard, Megaphone, Palette,
  Plug, ScrollText, Settings, UsersRound, Wallet, Workflow, type LucideIcon,
} from "lucide-react";
import { hasPermission, type AuthUser } from "@services/rbac";
import type { Permission } from "@services/permissions";

export type NavItem = {
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
  group: "Overview" | "Business" | "Organisation" | "System";
  /** The server checks this on the page and on every API route. Hiding the link is only a convenience. */
  permission: Permission | "authenticated";
  description: string;
  /** Build plan phase that delivers the module. */
  phase: number;
  /** False shows an explicit "not built yet" page rather than empty or invented data. */
  built: boolean;
  planned: string[];
};

export const NAV_GROUPS = ["Overview", "Business", "Organisation", "System"] as const;

export const NAV_ITEMS: NavItem[] = [
  { key: "home", label: "Home", href: "/", icon: Home, group: "Overview", permission: "authenticated", phase: 2, built: true,
    description: "Your starting point and the modules your role can open.", planned: [] },
  { key: "dashboard", label: "Executive Dashboard", href: "/dashboard", icon: LayoutDashboard, group: "Overview", permission: "dashboard.read", phase: 6, built: false,
    description: "Company performance at a glance, with every financial figure computed from posted journals.",
    planned: ["Revenue, expenses and cash from posted journals", "Sales pipeline and forecast", "Project health", "Items waiting for your approval"] },
  { key: "ai", label: "AI Command Centre", href: "/ai", icon: Bot, group: "Overview", permission: "agents.use", phase: 7, built: false,
    description: "Ask the Notify agents for briefings and actions, within your own permissions.",
    planned: ["Executive, Finance, CRM, Sales, Project, Marketing, Partnerships, HR and Operations agents", "Run history, usage and cost", "Approval for external or financial actions", "Voice with spoken replies"] },

  { key: "crm", label: "CRM", href: "/crm", icon: Building2, group: "Business", permission: "crm.read", phase: 3, built: false,
    description: "Organisations, contacts, leads and activities.",
    planned: ["Organisations and contacts", "Leads and activities", "Duplicate detection", "Pipeline view"] },
  { key: "sales", label: "Sales", href: "/sales", icon: Briefcase, group: "Business", permission: "sales.read", phase: 3, built: false,
    description: "Move deals from first contact to signed work.",
    planned: ["Kanban pipeline", "Proposals and quotations", "Targets and forecasts", "A won deal activates the client and creates a project and a draft invoice for approval"] },
  { key: "finance", label: "Finance", href: "/finance", icon: Wallet, group: "Business", permission: "finance.read", phase: 4, built: false,
    description: "Double-entry accounting with immutable posted journals.",
    planned: ["Chart of accounts, journals, reversals and period locking", "Invoices, payments, expenses and vendors", "Bank reconciliation, budgets, multi-currency (KES default) and configurable tax", "Trial balance, P&L, balance sheet and cash flow"] },
  { key: "projects", label: "Projects", href: "/projects", icon: FolderKanban, group: "Business", permission: "projects.read", phase: 5, built: false,
    description: "Deliver client work and see whether it is profitable.",
    planned: ["Tasks and Kanban", "Milestones", "Time tracking", "Profitability"] },
  { key: "marketing", label: "Marketing", href: "/marketing", icon: Megaphone, group: "Business", permission: "marketing.read", phase: 5, built: false,
    description: "Plan and track campaigns.", planned: ["Campaigns", "Content calendar", "Campaign results"] },
  { key: "partnerships", label: "Partnerships", href: "/partnerships", icon: Handshake, group: "Business", permission: "partnerships.read", phase: 5, built: false,
    description: "Manage partners and follow-ups.", planned: ["Partner records", "Agreements", "Follow-up reminders"] },

  { key: "people", label: "People", href: "/people", icon: UsersRound, group: "Organisation", permission: "hr.read", phase: 5, built: false,
    description: "Restricted HR records. Never exposed to general agents.", planned: ["Employee records", "Leave", "Contracts"] },
  { key: "documents", label: "Documents", href: "/documents", icon: FileText, group: "Organisation", permission: "documents.read", phase: 5, built: false,
    description: "Secure files and a searchable knowledge base.",
    planned: ["Secure upload and versioning", "Permissions and an approved-for-AI flag", "Parsing and vector search with citations"] },
  { key: "tasks", label: "Tasks & Calendar", href: "/tasks", icon: ClipboardList, group: "Organisation", permission: "tasks.read", phase: 5, built: false,
    description: "Your work and schedule in one place.", planned: ["My tasks", "Team tasks", "Calendar"] },

  { key: "users", label: "Users & Permissions", href: "/admin/users", icon: KeyRound, group: "System", permission: "users.manage", phase: 1, built: true,
    description: "Invite people, assign roles and manage access.", planned: [] },
  { key: "integrations", label: "Integrations", href: "/admin/integrations", icon: Plug, group: "System", permission: "integrations.manage", phase: 8, built: true,
    description: "Which external services have credentials. Settings screens arrive in Phase 8.", planned: [] },
  { key: "workflows", label: "Workflows", href: "/admin/workflows", icon: Workflow, group: "System", permission: "workflows.manage", phase: 7, built: false,
    description: "Background automation with retries and failure alerts.",
    planned: ["New lead, opportunity won, overdue invoice, project deadline and weekly report", "Retries, deduplication and a dead-letter queue", "Failure notifications and manual retry"] },
  { key: "audit", label: "Audit Logs", href: "/admin/audit", icon: ScrollText, group: "System", permission: "audit.read", phase: 2, built: true,
    description: "Who did what, and when.", planned: [] },
  { key: "settings", label: "System Settings", href: "/admin/settings", icon: Settings, group: "System", permission: "settings.manage", phase: 8, built: false,
    description: "Company-wide configuration.", planned: ["Company details", "Default currency and tax", "Retention policy"] },
  { key: "components", label: "Component Library", href: "/admin/components", icon: Palette, group: "System", permission: "settings.manage", phase: 2, built: true,
    description: "Every shared interface component, in the Notify theme.", planned: [] },
];

export function visibleNavKeys(user: AuthUser): string[] {
  return NAV_ITEMS.filter((item) => item.permission === "authenticated" || hasPermission(user, item.permission)).map((item) => item.key);
}

export function findNavItem(href: string) {
  return NAV_ITEMS.find((item) => item.href === href);
}

/** Longest match, so /admin/users/anything still highlights Users & Permissions. */
export function activeNavItem(pathname: string) {
  return [...NAV_ITEMS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((item) => item.href === pathname || (item.href !== "/" && pathname.startsWith(`${item.href}/`)));
}

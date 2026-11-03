import type { PrismaClient } from "@prisma/client";
import { hasPermission, type AuthUser } from "./rbac";

export type SearchResult = { type: string; id: string; title: string; subtitle?: string; href: string };

type Source = {
  permission: string;
  search: (db: PrismaClient, query: string) => Promise<SearchResult[]>;
};

/** Prisma passes % and _ to LIKE as wildcards, so they must be escaped to mean themselves. */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** Each module adds a source here. A source only runs if the caller holds its permission. */
const SOURCES: Source[] = [
  {
    permission: "users.manage",
    async search(db, query) {
      const contains = escapeLike(query);
      const users = await db.user.findMany({
        where: { OR: [{ email: { contains, mode: "insensitive" } }, { name: { contains, mode: "insensitive" } }] },
        take: 8, orderBy: { email: "asc" }, select: { id: true, email: true, name: true },
      });
      return users.map((u) => ({ type: "User", id: u.id, title: u.name ?? u.email, subtitle: u.email, href: "/admin/users" }));
    },
  },
  {
    permission: "crm.read",
    async search(db, query) {
      const contains = escapeLike(query);
      const text = { contains, mode: "insensitive" as const };
      const [organisations, contacts, leads] = await Promise.all([
        db.organisation.findMany({ where: { archivedAt: null, OR: [{ name: text }, { domain: text }] }, take: 6, orderBy: { name: "asc" }, select: { id: true, name: true, domain: true } }),
        db.contact.findMany({ where: { archivedAt: null, OR: [{ name: text }, { email: text }] }, take: 6, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, organisationId: true } }),
        db.lead.findMany({ where: { archivedAt: null, OR: [{ name: text }, { company: text }, { email: text }] }, take: 6, orderBy: { name: "asc" }, select: { id: true, name: true, company: true } }),
      ]);
      return [
        ...organisations.map((o) => ({ type: "Organisation", id: o.id, title: o.name, subtitle: o.domain ?? undefined, href: `/crm/organisations/${o.id}` })),
        ...contacts.map((c) => ({ type: "Contact", id: c.id, title: c.name, subtitle: c.email ?? undefined, href: `/crm/organisations/${c.organisationId}` })),
        ...leads.map((l) => ({ type: "Lead", id: l.id, title: l.name, subtitle: l.company ?? undefined, href: `/crm/leads?q=${encodeURIComponent(l.name)}` })),
      ];
    },
  },
  {
    permission: "sales.read",
    async search(db, query) {
      const rows = await db.opportunity.findMany({
        where: { title: { contains: escapeLike(query), mode: "insensitive" } }, take: 6, orderBy: { updatedAt: "desc" },
        select: { id: true, title: true, organisation: { select: { name: true } } },
      });
      return rows.map((o) => ({ type: "Deal", id: o.id, title: o.title, subtitle: o.organisation.name, href: `/sales/opportunities/${o.id}` }));
    },
  },
  {
    permission: "projects.read",
    async search(db, query) {
      const text = { contains: escapeLike(query), mode: "insensitive" as const };
      const [projects, tasks] = await Promise.all([
        db.project.findMany({ where: { name: text }, take: 6, orderBy: { updatedAt: "desc" }, select: { id: true, name: true, organisation: { select: { name: true } } } }),
        db.task.findMany({ where: { title: text, projectId: { not: null } }, take: 6, orderBy: { updatedAt: "desc" }, select: { id: true, title: true, projectId: true, project: { select: { name: true } } } }),
      ]);
      return [
        ...projects.map((p) => ({ type: "Project", id: p.id, title: p.name, subtitle: p.organisation.name, href: `/projects/${p.id}` })),
        ...tasks.map((t) => ({ type: "Task", id: t.id, title: t.title, subtitle: t.project?.name, href: `/projects/${t.projectId}` })),
      ];
    },
  },
  {
    permission: "marketing.read",
    async search(db, query) {
      const rows = await db.campaign.findMany({ where: { name: { contains: escapeLike(query), mode: "insensitive" } }, take: 6, select: { id: true, name: true } });
      return rows.map((c) => ({ type: "Campaign", id: c.id, title: c.name, href: `/marketing/${c.id}` }));
    },
  },
  {
    permission: "partnerships.read",
    async search(db, query) {
      const rows = await db.partner.findMany({ where: { archivedAt: null, name: { contains: escapeLike(query), mode: "insensitive" } }, take: 6, select: { id: true, name: true } });
      return rows.map((p) => ({ type: "Partner", id: p.id, title: p.name, href: `/partnerships/${p.id}` }));
    },
  },
  {
    permission: "hr.read",
    async search(db, query) {
      const rows = await db.employee.findMany({ where: { fullName: { contains: escapeLike(query), mode: "insensitive" } }, take: 6, select: { id: true, fullName: true, jobTitle: true } });
      return rows.map((e) => ({ type: "Employee", id: e.id, title: e.fullName, subtitle: e.jobTitle ?? undefined, href: `/people/${e.id}` }));
    },
  },
  {
    permission: "finance.read",
    async search(db, query) {
      const text = { contains: escapeLike(query), mode: "insensitive" as const };
      const [invoices, vendors] = await Promise.all([
        db.invoice.findMany({ where: { OR: [{ number: text }, { organisation: { name: text } }] }, take: 6, orderBy: { createdAt: "desc" }, select: { id: true, number: true, organisation: { select: { name: true } } } }),
        db.vendor.findMany({ where: { archivedAt: null, name: text }, take: 6, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      ]);
      return [
        ...invoices.map((i) => ({ type: "Invoice", id: i.id, title: i.number, subtitle: i.organisation.name, href: `/finance/invoices/${i.id}` })),
        ...vendors.map((v) => ({ type: "Vendor", id: v.id, title: v.name, href: "/finance/vendors" })),
      ];
    },
  },
];

export async function globalSearch(db: PrismaClient, user: AuthUser, query: string): Promise<SearchResult[]> {
  const allowed = SOURCES.filter((source) => hasPermission(user, source.permission));
  const results = (await Promise.all(allowed.map((source) => source.search(db, query)))).flat();
  // Document titles go through the same access rule as the documents themselves.
  if (hasPermission(user, "documents.read") || hasPermission(user, "hr.read")) {
    const { documentAccessFilter } = await import("./documents");
    const documents = await db.document.findMany({
      where: { ...documentAccessFilter(user), title: { contains: escapeLike(query), mode: "insensitive" } }, take: 6, orderBy: { updatedAt: "desc" }, select: { id: true, title: true },
    });
    results.push(...documents.map((d) => ({ type: "Document", id: d.id, title: d.title, href: `/documents/${d.id}` })));
  }
  return results;
}

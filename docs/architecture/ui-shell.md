# Interface shell and theme

## Theme
`src/app/theme.css` is the only place colours and radii are defined. Components use semantic Tailwind tokens such as `bg-primary` or `text-muted-foreground`. Do not write hex values in components, with one exception: the Colours section of the Component Library prints the hex codes as labels.

shadcn/ui components live in `src/components/ui` and are generated, so prefer changing tokens over editing them. Notify's own helpers are in `src/components/forms.tsx` and `src/components/shell`.

Chart data colours are in `src/app/chart-theme.css`, apart from the brand, because series need hues people can tell apart under any theme.

## Navigation
`src/lib/navigation.ts` lists every module with its permission, phase and whether it is built. The layout computes the visible keys on the server from the user's database roles and passes them to the sidebar, search and home page.

Hiding a link is only a convenience. Each page calls `requireUser(permission)`, and each API route has its own guard.

To build a module:
1. Add a real page at its route. A specific route takes priority over the `[module]` placeholder routes.
2. Set `built: true` on its entry in the registry.

Unbuilt modules show an explicit "Not built yet" page listing what is planned. They never show sample records or invented figures.

## Top bar
| Part | State | Notes |
|---|---|---|
| Sidebar toggle | Working | Collapses to icons and remembers the choice in a cookie. On phones it opens as a sheet. |
| Global search | Working | Ctrl+K. Filters modules in the browser and searches records through `/api/v1/search`. Each module adds a source to `packages/services/src/search.ts`, which only runs if the caller holds its permission. Users are the only source so far. |
| Notification centre | Working | Reads the `Notification` table and refreshes every 60 seconds while the tab is visible. It currently reports accepted invitations and role changes. |
| User menu | Working | Account and sign out. |
| Ask AI | Placeholder | Says the agents are not built until Phase 7. It does not simulate replies. |

## Admin screens
- **Audit Logs** reads real audit rows, with a filter by exact action and paging.
- **Integrations** shows whether each credential is present on the server. It never shows values, and presence does not prove a credential works. Credentials are set as environment variables or in Secrets Manager, not on this screen.
- **Component Library** shows every shared component. All its text and rows are labelled examples, not company data.

## Testing
`npm run test:e2e` runs against the standalone production server. `npm run test:e2e:dev` runs the same tests on `next dev`, because React Strict Mode runs effects twice only in dev and that hid a real invite bug. Stop any other dev server in this folder first; Next.js allows one per project.

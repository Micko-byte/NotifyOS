# Notify OS (0.8.0, Phases 1-7 of 8) — Notify Labs Limited

**Status: everything except payment integrations and deployment. This is not yet the complete product; modules from later phases show "Not built yet".** See the build plan in `CLAUDE.md`.

## What works
- Next.js 16 app with invitation-only sign-in: email and password (Argon2id), optional authenticator MFA, Google OAuth.
- A server-side permission guard on every API route, with roles read from the database on each request.
- User administration: invite, assign roles, suspend, reset a password or MFA, with audit logs.
- The interface shell: permission-filtered sidebar, top bar, global search, notification centre, user menu and one central theme file.
- Audit log viewer, integration status page and a component library.
- CRM: organisations, contacts, leads with conversion, activities and duplicate detection.
- Sales: Kanban pipeline, proposals, quotations, targets and forecast.
- Winning a deal activates the client and creates a project and an invoice that someone else must approve.
- Finance: double-entry ledger with database-enforced immutable journals, reversals and period locking; invoices, payments, expenses and vendors; multi-currency with KES as base; configurable tax; budgets; bank reconciliation; trial balance, profit and loss, balance sheet and cash flow.
- Projects with task boards, milestones, time tracking and profitability; tasks and a calendar.
- Marketing campaigns and a content calendar; partners, agreements and follow-ups.
- People: restricted HR records with encrypted sensitive fields, and leave.
- Documents: secure upload, versions, role-based access, an approved-for-AI flag, and search with citations.
- An executive dashboard with every financial figure computed from posted journals, limited by role.
- Nine AI agents with typed server-side tools, autonomy levels and approval for financial actions, a floating voice assistant, and seven background workflows with retries and a dead-letter queue. These need OPENAI_API_KEY and REDIS_URL, and say so clearly without them.

Details: [identity and security](docs/architecture/identity-and-security.md), [interface shell](docs/architecture/ui-shell.md), [CRM and sales](docs/architecture/crm-and-sales.md), [finance](docs/architecture/finance.md), [projects, people and documents](docs/architecture/projects-people-documents.md), [dashboard](docs/architecture/dashboard.md), [agents, workflows and voice](docs/architecture/agents-and-workflows.md), [data protection](docs/security/data-protection.md), [database](docs/architecture/database.md), [OpenAPI](docs/api/openapi.yaml).

## Not built yet
Phase 8: payment integrations, Docker and AWS.

## Setup
```
cp .env.example .env     # fill in; never commit
npm install
npx prisma migrate deploy
npm run db:seed
npm run admin:invite -- you@example.com --open     # opens a one-time link to set a Super Admin's password
npm run dev
```
`admin:invite` only works for accounts already in the database, such as the seeded Super Admins, and only until they activate. With Google configured, a seeded Super Admin can use Google instead.

`ENCRYPTION_KEY` must be exactly 32 bytes (`openssl rand -base64 32`). Without a valid key, MFA enrolment reports the problem and everything else keeps working.

## Tests
```
npx playwright install chromium     # once
npm test                            # unit and integration tests
npm run test:e2e                    # browser and API tests against a production build
npm run test:e2e:dev                # the same tests on next dev; stop other dev servers first
npx tsc --noEmit
```
Tests run against a disposable local Postgres that the scripts start and remove. They never use the database in `.env`.

Not covered by automated tests: the Google OAuth round trip, which needs real credentials. The rules behind it are covered in `tests/integration/identity.test.ts`.

## Turning on agents, voice and workflows
1. Set `OPENAI_API_KEY` in `.env`. Agents, voice and vector search stay off, with a clear message, until then.
2. Set `REDIS_URL` to a Redis 6.2 or later that keeps its data. BullMQ needs `maxmemory-policy noeviction`.
3. Run the worker beside the web app:

```bash
npm run worker
```

Without the worker, the app keeps saving work, and Workflows says that nothing is running. To include the real queue test, point `TEST_REDIS_URL` at a throwaway Redis before `npm test`.

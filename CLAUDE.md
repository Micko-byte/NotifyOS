# Notify OS
Monorepo. Money = Decimal only. Posted journals immutable (reverse, never edit). Authorisation server-side via DB roles. Agents never exceed user permissions; Level 3 needs approval. Run `npm test` before committing.

## Build plan (run in an environment with Postgres/Supabase + Prisma engine access)
Verify each phase with `npm test`, `npx prisma migrate dev`, and Playwright before starting the next.
1. Next.js app + Auth.js (Google, Argon2id credentials, invitation-only) + server-side permission guard on every route handler.
2. Layout, theme (#132D30 / #113337 / #DAF5F6 / #F5F8F7), permission-filtered sidebar.
3. Remaining Prisma models + migrations; CRM CRUD; sales Kanban; WON -> client + project + draft invoice (approval gated).
4. Accounting API on top of packages/services/src/accounting.ts (posting in transactions, immutable posted journals, reports).
5. Projects, marketing, partnerships, HR (restricted), documents + knowledge.
6. Dashboard from posted journals only.
7. OpenAI agents (server-side tools, autonomy levels), BullMQ workflows, voice.
8. Integrations (Paystack/M-Pesa verified webhooks), Dockerfile, AWS IaC, OpenAPI, e2e tests.
Done: Phase 1 (see docs/architecture/identity-and-security.md). Existing, tested: accounting.ts, rbac.ts, identity.ts. Phases 2-8 are unbuilt.

## Rules added in Phase 1
- Build every /api/v1 handler with secured() or publicRoute() from src/lib/server/api.ts; a test fails otherwise. New routes also go in docs/api/openapi.yaml.
- Every migration that creates a table must enable row level security on it; a test fails otherwise.
- `npm test` and `npm run test:e2e` use a disposable local Postgres. Never point them at Supabase.

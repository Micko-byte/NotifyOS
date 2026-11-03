# Notify OS (foundation release 0.1.0) — Notify Labs Limited

**Status: foundation only. This is NOT the complete product described in the master specification.**

## Implemented and tested (10 passing Vitest tests)
- `packages/services/src/accounting.ts`: balanced-journal validation, non-mutating reversals, period locking, server-side Decimal invoice totals (tax rate is input, not hardcoded), posted-only trial balance, idempotent webhook check.
- `packages/services/src/rbac.ts`: permission checks, Super Admin role-grant restriction, agent autonomy levels 1–3 with approval gate, agents bounded by user permissions.
- `prisma/schema.prisma`: core subset (identity/RBAC, CRM, double-entry finance, payments with unique provider refs, webhook events, agents, approvals, audit logs). Not yet validated with `prisma validate` or migrated (Prisma engine downloads were unavailable in the build sandbox).
- `prisma/seed.ts`: roles + three invited Super Admins (role in DB; no email checks in UI).

## NOT implemented
Next.js app/UI, Auth.js (Google + Argon2id + MFA), REST /api/v1, most schema tables (projects, marketing, partnerships, HR, files, knowledge/vector, workflows), BullMQ worker, OpenAI agents, voice, Paystack/M-Pesa adapters, AWS IaC, Docker, OpenAPI, Playwright/integration tests, migrations.

## Run
```
cp .env.example .env   # fill values; never commit
npm install && npm test
npx prisma migrate dev && npm run db:seed   # needs PostgreSQL
```

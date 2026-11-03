# Notify OS (0.3.0, Phases 1-2 of 8) — Notify Labs Limited

**Status: sign-in, permissions and the interface shell only. This is not yet the complete product; most modules show "Not built yet".** See the build plan in `CLAUDE.md`.

## What works
- Next.js 16 app with invitation-only sign-in: email and password (Argon2id), optional authenticator MFA, Google OAuth.
- A server-side permission guard on every API route, with roles read from the database on each request.
- User administration: invite, assign roles, suspend, reset a password or MFA, with audit logs.
- The interface shell: permission-filtered sidebar, top bar, global search, notification centre, user menu and one central theme file.
- Audit log viewer, integration status page and a component library.
- Accounting and RBAC rules in `packages/services/src`. The accounting rules have no API or screens yet.

Details: [identity and security](docs/architecture/identity-and-security.md), [interface shell](docs/architecture/ui-shell.md), [OpenAPI](docs/api/openapi.yaml).

## Not built yet
Phases 3 to 8: CRM, sales, accounting API, projects, marketing, partnerships, HR, documents, dashboard, AI agents, workflows, voice, payment integrations, Docker and AWS.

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

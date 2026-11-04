# Identity, permissions and security

## Layout
- `packages/services/src`: business logic with no Next.js imports, so background workers can reuse it. It takes the Prisma client as an argument.
- `src/app/api/v1`: thin route handlers that validate input and call a service.
- `src/lib/server/api.ts`: the guard every handler is built with.
- `src/auth.ts`: Auth.js configuration.

## How a request is authorised
1. The Auth.js cookie (a signed, encrypted JWT) holds only the user id and a `sessionVersion`. It holds no roles.
2. `getCurrentUser()` loads the user and their roles from the database on every request. It returns nothing unless the status is `ACTIVE` and `sessionVersion` matches.
3. `secured({ permission }, handler)` checks the permission with `hasPermission` from `rbac.ts`.

So a role change or suspension takes effect on the next request. Suspending a user, resetting their MFA and changing a password all bump `sessionVersion`, which ends existing sessions. The interface hides links the user cannot use, but that is only a convenience; it is never what grants access.

Two tests keep the guard honest:
- `tests/unit/route-guard.test.ts` fails if a handler under `/api` is not built with `secured()` or `publicRoute()`, or if a public route is not on its allowlist.
- `tests/e2e/api-guard.spec.ts` finds every secured route and checks that it returns 401 to an anonymous caller, against a running production build.

Pages call `requireUser(permission)` themselves, because layouts do not re-run on client-side navigation.

## Invitation-only sign-in
- Nobody can register. An account only starts from an invitation or the seed.
- Links are one-time, 256-bit random tokens. Only the SHA-256 hash is stored. Invitations last 7 days and password resets 24 hours.
- The token travels in the URL fragment, which browsers do not send to servers. The page removes it from the address bar on load.
- **No email provider is configured**, so the admin receives the link and delivers it. Nothing pretends to send mail.
- Google sign-in never creates an account. It needs a verified Google email that matches a user who is active, is seeded, or has a live invitation.
- First login for a seeded Super Admin when Google is not set up: `npm run admin:invite -- <email>` from a trusted shell prints a one-time link.

## Admin rules (enforced in `identity.ts`, tested in `tests/integration/identity.test.ts`)
- An admin role is `SUPER_ADMIN` or any role holding `*` or `users.manage`. Only a Super Admin can grant or remove one.
- Anyone else with `users.manage` can only grant permissions they hold themselves.
- Only a Super Admin can suspend, reset or edit an account holding an admin role, which prevents takeover by password reset.
- The last Super Admin cannot be removed or suspended. An advisory lock stops two admins removing each other simultaneously.
- Every admin action writes an audit row in the same transaction as the change.

## Passwords and MFA
- Argon2id, m=19456 KiB, t=2, p=1, minimum 12 characters.
- Unknown emails still run a password verification, so timing does not reveal which emails exist.
- MFA is optional TOTP. The secret is AES-256-GCM encrypted with `ENCRYPTION_KEY`, which must be exactly 32 bytes. A shorter key is refused with a message naming the variable, rather than being stretched.
- Known limitation: a TOTP code can be reused within its validity window. Login rate limiting bounds the risk, but there is no replay tracking yet.

## Rate limiting
Counters live in Postgres (`RateLimitBucket`), so they hold across instances and do not depend on Redis.
- Login: 10 attempts per 15 minutes per email and address, 50 per email, 200 per address.
- Accepting an invitation: 20 per 15 minutes per address.

Client addresses come from the last `X-Forwarded-For` entry, which assumes a load balancer that appends to it, as AWS ALB does.

## Cross-site protection
State-changing `/api/v1` requests are refused when `Origin` does not match `AUTH_URL`. Bodies must be JSON, which forces a CORS preflight that is never approved. Auth.js protects its own endpoints with its CSRF token. Payment webhooks in Phase 8 will use signature verification instead.

## Supabase row level security
Supabase exposes the `public` schema through its Data API. Migration `identity_and_rls` turns on RLS for every table with no policies, so the `anon` and `authenticated` roles see nothing. The app connects as the table owner, which bypasses RLS.

**Every future migration that creates a table must enable RLS on it.** An integration test fails if any public table lacks it.

## Test isolation
`npm test` and `npm run test:e2e` run against a disposable local Postgres started by `scripts/with-test-db.ts`. Environment variables set there override `.env`, and the helpers that truncate tables refuse any host other than localhost.
- `next build` copies `.env` into `.next/standalone`. `.dockerignore` keeps it out of the image, so configuration is passed as runtime environment variables.

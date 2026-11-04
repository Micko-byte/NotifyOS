# Notify OS: backend architecture

For the engineer connecting Notify OS to other systems. Version 0.9.0. The machine-readable contract is `docs/api/openapi.yaml` (OpenAPI 3.1).

## At a glance

Notify OS is one Next.js application with one background worker, backed by PostgreSQL on Supabase and Redis.

| Layer | Technology | Where |
|---|---|---|
| HTTP API | Next.js 16 Route Handlers under `/api/v1` | `src/app/api/v1` |
| Route guard | `secured()` and `publicRoute()` | `src/lib/server/api.ts` |
| Business logic | Plain TypeScript, no Next.js imports | `packages/services/src` |
| Validation | Zod 4 | `packages/services/src/schemas.ts` and each route |
| Database | PostgreSQL through Prisma 5 | `prisma/schema.prisma` |
| Sign-in | Auth.js 5: Google and Argon2id passwords, invitation only, optional MFA | `src/auth.ts` |
| Background work | BullMQ on Redis, with a transactional outbox | `workflows.ts`, `workflow-worker.ts`, `scripts/worker.ts` |
| AI | OpenAI Responses API, speech-to-text and text-to-speech, server side only | `openai.ts`, `agent-*.ts` |
| Payments | Paystack and M-Pesa (Daraja STK push) | `payment-gateways.ts` |
| Hosting | Docker on AWS ECS Fargate | `Dockerfile`, `infra/terraform` |

```
Browser ── session cookie ──> Next.js app ──> packages/services ──> PostgreSQL (Supabase)
Paystack ── signed webhook ─────^   |   ^                                   ^
M-Pesa ─── secret-address callback ─┘   |                                   |
                      OpenAI, Paystack, Daraja <── outbound HTTPS           |
                                                                            |
                         Worker ── BullMQ on Redis ─────────────────────────┘
```

## What you need to know before connecting anything

1. **The API has no API keys or service accounts.** Every endpoint except those marked Public needs a person's Auth.js session cookie. A server-to-server client cannot call it today. If you need one, add a new credential type inside `secured()`, so it keeps the same permission checks. Do not add a route that bypasses the guard.
2. **Browser calls must be same-origin.** A state-changing request whose `Origin` differs from `AUTH_URL` gets a 403, and no CORS is approved. A front end on another domain needs this changed deliberately.
3. **Money is a string on the wire**, such as `"1160.00"`, and is calculated with Decimal. Never pass it through a JavaScript number.
4. **Posted journals cannot change.** Database triggers refuse it. Corrections are reversals.
5. **Financial figures come only from the ledger**, through `reports.ts` or posted journals, not from invoices.
6. **The person who requests an approval can never decide it**, Super Admins included. So at least two active approvers are needed.

## Requests and responses

Base path: `/api/v1`. JSON bodies need `Content-Type: application/json`.

| Outcome | Shape |
|---|---|
| Success | `{ "data": ... }`. Some return 204 with no body |
| Failure | `{ "error": { "code", "message", "details" } }` |

| Status | Meaning |
|---|---|
| 400 | Bad input, or an accounting rule was broken |
| 401 | Not signed in, or the session was ended |
| 403 | Missing permission, or a cross-site request |
| 404 | Not found |
| 409 | The current state does not allow this |
| 413 | Webhook body over 1 MB |
| 415 | Not JSON |
| 422 | Validation failed; `details` lists the fields |
| 429 | Rate limited; see `Retry-After` |
| 500 | Unexpected error. Only the type and message are logged, because a full Prisma error can include values |
| 502 | A payment provider refused or could not be reached |
| 503 | A credential is missing; the message names the variable, never its value |

## Sign-in and permissions

- The cookie is a signed, encrypted JWT holding only the user id and a `sessionVersion`.
- Each request reloads the user and roles from the database, so a role change or suspension applies on the next request. Password changes, suspensions and MFA resets end existing sessions.
- `secured({ permission }, handler)` checks the permission on the server. Hiding something in the interface is never the security check.
- Sign-up is by invitation only. Only a Super Admin can grant or change admin roles, and admin actions are audited.
- Two tests enforce this: `tests/unit/route-guard.test.ts` fails if a handler skips the guard or a public route is not on its allowlist, and `tests/e2e/api-guard.spec.ts` checks that every secured route refuses an anonymous caller.

**Public routes:** `GET /health`, `POST /invitations/accept` and the two payment webhooks. Auth.js also serves its own routes under `/api/auth`.

## Business rules that live in the services

| Rule | Where |
|---|---|
| `postEntry` is the only way to reach the ledger | `ledger.ts` |
| Every HR function checks an `hr.*` permission itself. Agents get none | `people.ts` |
| Documents are listed only through `documentAccessFilter`; agents read them only through `searchDocuments` with `forAgent: true` | `documents.ts` |
| Winning a deal creates the client, project and a draft invoice, and issuing it needs approval | `sales.ts`, `approvals.ts` |
| Workflow handlers change data only inside their transaction, so a retry cannot repeat a side effect | `workflows.ts` |
| Agents reach data only through typed tools and never exceed the user's permissions. Level 3 actions need approval | `agent-tools.ts`, `agent-runner.ts` |

## Database

Prisma owns the schema, and migrations live in `prisma/migrations`. Every table has row level security on. The application connects as the database owner, so the checks that matter are in the API layer. Row level security keeps Supabase's public REST interface away from the data, so do not connect client-side Supabase keys to these tables.

`DATABASE_URL` is the pooled connection for the app, and `DIRECT_URL` is the direct one for migrations. Table groups are in `docs/architecture/database.md`.

## Background workflows

Saving a business event never depends on Redis:

1. A service calls `emitWorkflow` inside its own transaction, which writes a `WorkflowRun` row. A repeated key does nothing.
2. The worker (`npm run worker`) sends queued rows to BullMQ.
3. `executeRun` claims the run atomically and runs the handler in one transaction. Failures retry, then become `DEAD` and can be retried by hand at `POST /workflows/runs/{id}/retry`.

New events go through `emitWorkflow`. Details are in `docs/architecture/agents-and-workflows.md`.

## Payments

```
Staff press "Paystack link" or "M-Pesa prompt" on an issued invoice
  -> POST /invoices/{id}/payment-requests creates a PaymentRequest (PENDING)
  -> Provider contacts the customer
  -> Provider calls our webhook
  -> We check the message, then ask the provider directly whether it is true
  -> recordPayment posts the journal, and the invoice updates
```

| | Paystack | M-Pesa |
|---|---|---|
| Message check | HMAC-SHA512 of the raw body in `x-paystack-signature`, compared in constant time | Secret in the address, `MPESA_CALLBACK_TOKEN`. Daraja signs nothing |
| Second check | `GET /transaction/verify/{reference}`, including amount and currency | An STK query to Daraja, plus the amount in the callback |
| Reference | The `PaymentRequest` id | `CheckoutRequestID` |
| Limits | Amount sent in cents | KES only, whole shillings |

**Double posting:** `Payment` is unique on provider and reference, so a repeat cannot post twice, even for copies arriving at the same moment. `WebhookEvent` records what was handled.

**When a message goes missing:** `POST /payment-requests/{id}/check` asks the provider again. It is the "Check status" button on the invoice.

**When money arrives but cannot be applied**, such as a different amount, an invoice already paid or a closed period: the request becomes `NEEDS_REVIEW`, nothing is posted, and everyone with `finance.write` is notified. A person then records or refunds it.

**Who triggers requests:** staff with `finance.write`. Customers have no portal, and agents have no payment tool.

**To turn them on:**
- Paystack: set `PAYSTACK_SECRET_KEY`, and register `https://YOUR_DOMAIN/api/v1/webhooks/paystack` in its dashboard. You can also allow only its published webhook addresses at the load balancer: 52.31.139.75, 52.49.173.169, 52.214.14.220.
- M-Pesa: set the five `MPESA_*` credentials, and `MPESA_ENV=production` when ready. The callback address is sent with each request. Keep it out of access logs, because it contains the secret.

**Not verified:** neither provider has been called for real. Tests use a stand-in. The Paystack details were checked against its documentation. Safaricom's documentation could not be opened, so **the M-Pesa request and callback formats are from memory. Test against the Daraja sandbox before relying on them**, especially the STK query and how it reports a payment still in progress.

## Configuration

All values are environment variables, and `.env.example` lists them. In AWS they come from Secrets Manager.

| Variable | Needed for | Required |
|---|---|---|
| `DATABASE_URL`, `DIRECT_URL` | Database | Yes |
| `AUTH_SECRET` | Session cookies | Yes |
| `AUTH_URL` | Public address and allowed origin | Yes |
| `ENCRYPTION_KEY` | MFA and encrypted HR fields; exactly 32 bytes | Yes |
| `REDIS_URL` | Workflows | For workflows |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in | Optional |
| `OPENAI_API_KEY` | Sekani, voice and vector search | For AI |
| `OPENAI_BASE_URL`, `OPENAI_EMBEDDINGS` | A gateway; turning off vector search | Optional |
| `PAYSTACK_SECRET_KEY` | Paystack | For Paystack |
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, `MPESA_CALLBACK_TOKEN` | M-Pesa | For M-Pesa |
| `MPESA_ENV` | `sandbox` (default) or `production` | Optional |

A missing credential gives a clear error, and nothing is ever simulated. The admin Integrations screen shows which are present, never their values.

## Deployment

- **Images:** `Dockerfile` builds `app` (the Next.js standalone server, on port 3000) and `worker`, which also runs migrations.
- **Local:** `docker compose up --build`.
- **AWS:** `infra/terraform` creates the network, HTTPS load balancer, two ECS services, ECR, ElastiCache Redis, Secrets Manager entries and logs. Steps are in `infra/terraform/README.md`.
- **Health check:** `GET /api/v1/health` also checks the database.
- **Scaling:** the app is stateless, and uploads and rate limits are in PostgreSQL, so more tasks can run side by side. Run one worker unless you have tested more.

## Adding an endpoint

1. Put the logic in `packages/services/src`, taking the Prisma client as an argument.
2. Add the route with `secured()`, or `publicRoute()` plus an allowlist entry in `tests/unit/route-guard.test.ts`.
3. Add it to `docs/api/openapi.yaml`, because a test fails otherwise.
4. Any new table needs row level security in its migration, because a test fails otherwise.
5. Run `npm test`, `npm run test:e2e` and `npm run test:e2e:dev`. Tests use a disposable local Postgres, so never point them at Supabase.

## Known gaps

| Gap | Effect |
|---|---|
| No machine-to-machine credentials | External systems cannot call the API yet |
| Real OpenAI, Redis, Paystack and M-Pesa never called | Formats and behaviour are proven only against stand-ins, apart from the published Paystack details |
| Docker image and Terraform not run | No Docker or Terraform on the build machine. `.github/workflows/ci.yml` builds and boots the images and validates Terraform once pushed. Terraform has never been applied |
| No screen for editing integration credentials | They are set as environment variables or in Secrets Manager |
| No error reporting service | Errors go to logs only |
| No email | Invoices and notifications stay in the app |
| No automatic data retention, or tools for data subject requests | See `docs/security/data-protection.md` |
| No virus scanning of uploads, or `ENCRYPTION_KEY` rotation | Same document |
| No customer portal or credit notes | Staff start payments, and an invoice is voided and re-issued before any payment |
| No separation of duties on manual journals and payments | Anyone with `finance.write` can post them alone |

## All endpoints

Generated from the route files. Paths are relative to `/api/v1`. Access shows the permission the server requires.

### Platform

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/approvals` | `approvals.decide` | List approval requests |
| POST | `/approvals/{id}/decide` | `approvals.decide` | Approve or reject. The requester cannot decide their own request, and rejecting needs a note |
| GET | `/health` | Public | Liveness and database check |
| GET | `/notifications` | Any signed-in user | Your latest notifications and unread count |
| POST | `/notifications/read` | Any signed-in user | Mark your notifications as read; all of them when ids is omitted |
| GET | `/search` | Any signed-in user | Global search across the modules your permissions allow |

### Identity

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/audit-logs` | `audit.read` | Read audit logs |
| GET | `/invitations` | `users.manage` | List invitations |
| POST | `/invitations` | `users.manage` | Invite a user and get a one-time link to deliver |
| DELETE | `/invitations/{id}` | `users.manage` | Revoke an unused invitation |
| POST | `/invitations/accept` | Public | Set a password using a one-time link |
| GET | `/me` | Any signed-in user | The signed-in user with roles and permissions |
| DELETE | `/me/mfa` | Any signed-in user | Turn off MFA with a current code |
| POST | `/me/mfa` | Any signed-in user | Begin authenticator enrolment; returns the secret and a QR code |
| POST | `/me/mfa/confirm` | Any signed-in user | Confirm enrolment with the first code |
| POST | `/me/password` | Any signed-in user | Change your own password; ends all of your sessions |
| GET | `/roles` | `users.manage` | List roles and their permissions |
| GET | `/users` | `users.manage` | List users |
| DELETE | `/users/{id}/mfa` | `users.manage` | Reset another user's MFA after a lost authenticator |
| POST | `/users/{id}/password-reset` | `users.manage` | Issue a one-time password reset link |
| PUT | `/users/{id}/roles` | `users.manage` | Replace a user's roles |
| PUT | `/users/{id}/status` | `users.manage` | Suspend or reactivate a user; ends their sessions |

### CRM

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/activities` | `crm.read` | List activities |
| POST | `/activities` | `crm.write` | Log an activity against a CRM record |
| PATCH | `/activities/{id}` | `crm.write` | Complete or reopen an activity |
| GET | `/contacts` | `crm.read` | List contacts |
| POST | `/contacts` | `crm.write` | Create a contact |
| DELETE | `/contacts/{id}` | `crm.write` | Archive a contact |
| PATCH | `/contacts/{id}` | `crm.write` | Update a contact |
| GET | `/crm/duplicates` | `crm.read` | Check a record for duplicates, or list existing duplicates when no fields are given |
| GET | `/leads` | `crm.read` | List leads |
| POST | `/leads` | `crm.write` | Create a lead |
| PATCH | `/leads/{id}` | `crm.write` | Update a lead or its status |
| POST | `/leads/{id}/convert` | `crm.write` | Convert a lead to an organisation, contact and opportunity |
| GET | `/organisations` | `crm.read` | List organisations |
| POST | `/organisations` | `crm.write` | Create an organisation; 409 with matches if it looks like a duplicate, unless allowDuplicate is true |
| DELETE | `/organisations/{id}` | `crm.write` | Archive an organisation with no open deals |
| GET | `/organisations/{id}` | `crm.read` | Get an organisation with its contacts, deals and activities |
| PATCH | `/organisations/{id}` | `crm.write` | Update an organisation |

### Sales

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/opportunities` | `sales.read` | List deals for the board |
| POST | `/opportunities` | `sales.write` | Create a deal |
| GET | `/opportunities/{id}` | `sales.read` | Get a deal with its activity, documents, project and invoice |
| PATCH | `/opportunities/{id}` | `sales.write` | Update an unwon deal |
| POST | `/opportunities/{id}/stage` | `sales.write` | Move a deal. WON activates the client and creates a project and an invoice waiting for approval, all or nothing |
| GET | `/proposals` | `sales.read` | List proposals |
| POST | `/proposals` | `sales.write` | Create a proposal |
| PATCH | `/proposals/{id}` | `sales.write` | Edit a draft proposal or change its status |
| GET | `/quotations` | `sales.read` | List quotations |
| POST | `/quotations` | `sales.write` | Create a quotation; totals are calculated on the server |
| DELETE | `/quotations/{id}` | `sales.write` | Delete a draft quotation |
| PATCH | `/quotations/{id}` | `sales.write` | Change a quotation's status |
| GET | `/sales/forecast` | `sales.read` | Pipeline, weighted forecast, won and target per currency for the current quarter |
| GET | `/sales/targets` | `sales.read` | List sales targets |
| POST | `/sales/targets` | `sales.write` | Create a sales target |
| DELETE | `/sales/targets/{id}` | `sales.write` | Delete a sales target |

### Finance

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/accounts` | `finance.read` | Chart of accounts |
| POST | `/accounts` | `finance.write` | Add an account |
| PATCH | `/accounts/{id}` | `finance.write` | Rename, deactivate or reclassify an account. Code and type stay fixed |
| POST | `/bank/matches` | `finance.write` | Match a statement line to a posted journal line of equal amount |
| DELETE | `/bank/matches/{id}` | `finance.write` | Remove a match |
| GET | `/bank/reconciliation` | `finance.read` | Statement lines, outstanding ledger lines and suggested matches for an account |
| POST | `/bank/statements` | `finance.write` | Import a CSV bank statement: date, description, amount, reference. All or nothing, and duplicates are skipped |
| GET | `/budgets` | `finance.read` | List budgets |
| POST | `/budgets` | `finance.write` | Create a budget on revenue and expense accounts |
| DELETE | `/budgets/{id}` | `finance.write` | Delete a budget |
| GET | `/budgets/{id}` | `finance.read` | Budget against posted actuals |
| GET | `/exchange-rates` | `finance.read` | List exchange rates to KES |
| POST | `/exchange-rates` | `finance.write` | Set a currency's rate from a date |
| GET | `/expenses` | `finance.read` | List expenses |
| POST | `/expenses` | `finance.write` | Record an expense and post it. Without paidFromAccountId it credits accounts payable |
| POST | `/expenses/{id}/pay` | `finance.write` | Pay an unpaid expense and post it |
| POST | `/expenses/{id}/void` | `finance.write` | Void an expense by reversing its journals |
| GET | `/finance/settings` | `finance.read` | Finance settings |
| PUT | `/finance/settings` | `finance.approve` | Change finance settings |
| GET | `/invoices` | `finance.read` | List invoices with paid and balance |
| POST | `/invoices` | `finance.write` | Create a draft invoice; totals are calculated on the server |
| GET | `/invoices/{id}` | `finance.read` | Get an invoice with lines and payments |
| PUT | `/invoices/{id}` | `finance.write` | Replace a draft invoice's lines |
| GET | `/invoices/{id}/payment-requests` | `finance.read` | List Paystack and M-Pesa requests for an invoice |
| POST | `/invoices/{id}/payment-requests` | `finance.write` | Create a Paystack payment link or send an M-Pesa prompt. Nothing is posted until the provider confirms |
| POST | `/invoices/{id}/submit` | `finance.write` | Send a rejected draft invoice back for approval |
| POST | `/invoices/{id}/void` | `finance.write` | Void an invoice. An issued one is reversed in the ledger; payments must be reversed first |
| GET | `/journals` | `finance.read` | List journals |
| POST | `/journals` | `finance.write` | Create a draft manual journal, in KES |
| DELETE | `/journals/{id}` | `finance.write` | Delete a draft journal. Posted journals are refused |
| GET | `/journals/{id}` | `finance.read` | Get a journal with its lines |
| PUT | `/journals/{id}` | `finance.write` | Replace a draft journal. Posted journals are refused |
| POST | `/journals/{id}/post` | `finance.write` | Post a draft. It must balance and its period must be open. Posted journals are immutable |
| POST | `/journals/{id}/reverse` | `finance.write` | Reverse a posted manual journal with a new swapped journal |
| POST | `/payment-requests/{id}/check` | `finance.write` | Ask the provider for the current state of a pending request, for when its message never arrived |
| GET | `/payments` | `finance.read` | List payments |
| POST | `/payments` | `finance.write` | Record a payment against an issued invoice and post it. Overpayment is refused |
| POST | `/payments/{id}/reverse` | `finance.write` | Reverse a payment in the ledger and restore the invoice balance |
| GET | `/periods` | `finance.read` | List accounting periods |
| POST | `/periods` | `finance.approve` | Open the calendar month containing a date |
| POST | `/periods/{id}/lock` | `finance.approve` | Lock or unlock a period. Unlocking needs a reason |
| GET | `/reports/balance-sheet` | `finance.read` | Balance sheet at a date, from posted journals, in KES |
| GET | `/reports/cash-flow` | `finance.read` | Direct-method cash flow for a period, from posted journals, in KES |
| GET | `/reports/profit-and-loss` | `finance.read` | Profit and loss for a period, from posted journals, in KES |
| GET | `/reports/trial-balance` | `finance.read` | Trial balance to a date, from posted journals, in KES |
| GET | `/tax-rates` | `finance.read` | List tax rates |
| POST | `/tax-rates` | `finance.approve` | Add a tax rate |
| PATCH | `/tax-rates/{code}` | `finance.approve` | Change a tax rate. Existing documents keep the rate they used |
| GET | `/vendors` | `finance.read` | List vendors |
| POST | `/vendors` | `finance.write` | Add a vendor |
| DELETE | `/vendors/{id}` | `finance.write` | Archive a vendor |
| PATCH | `/vendors/{id}` | `finance.write` | Update a vendor |

### Payment webhooks

| Method | Path | Access | What it does |
|---|---|---|---|
| POST | `/webhooks/mpesa/{token}` | Public | M-Pesa STK callbacks. Public. Daraja signs nothing, so the address holds a secret and the result is confirmed by querying Daraja |
| POST | `/webhooks/paystack` | Public | Paystack events. Public, and authenticated by the x-paystack-signature HMAC-SHA512 over the raw body |

### Dashboard

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/dashboard` | `dashboard.read` | Executive dashboard. Financial figures come from posted journals only, in KES |

### Projects

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/calendar` | `tasks.read` | Dated items from every module the caller can read |
| POST | `/calendar/events` | `tasks.write` | Add a calendar event |
| DELETE | `/calendar/events/{id}` | `tasks.write` | Delete your own event |
| GET | `/cost-rates` | `finance.write` | Hourly cost rates |
| POST | `/cost-rates` | `finance.write` | Set a person's hourly cost from a date |
| PATCH | `/milestones/{id}` | `projects.write` | Complete or reopen a milestone |
| GET | `/projects` | `projects.read` | List projects |
| POST | `/projects` | `projects.write` | Create a project |
| GET | `/projects/{id}` | `projects.read` | Get a project with its milestones |
| PATCH | `/projects/{id}` | `projects.write` | Update a project |
| POST | `/projects/{id}/milestones` | `projects.write` | Add a milestone |
| GET | `/projects/{id}/profitability` | `projects.read` | Revenue and direct costs from posted journals, plus estimated labour |
| GET | `/projects/{id}/time` | `projects.read` | Time logged on a project. Cost rates are never included |
| GET | `/tasks` | `tasks.read` | List tasks. Project tasks also need projects.read |
| POST | `/tasks` | `tasks.write` | Create a task |
| DELETE | `/tasks/{id}` | `tasks.write` | Delete a task with no time logged |
| PATCH | `/tasks/{id}` | `tasks.write` | Update a task |
| POST | `/time-entries` | `tasks.write` | Log your own time |
| DELETE | `/time-entries/{id}` | `tasks.write` | Delete your own time, or anyone's with projects.write |

### Marketing and partners

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/campaigns` | `marketing.read` | List campaigns |
| POST | `/campaigns` | `marketing.write` | Create a campaign |
| GET | `/campaigns/{id}` | `marketing.read` | Campaign with results from real leads, deals and posted expenses |
| PATCH | `/campaigns/{id}` | `marketing.write` | Update a campaign |
| GET | `/content` | `marketing.read` | Content calendar |
| POST | `/content` | `marketing.write` | Add a content item. Nothing is published to any channel |
| PATCH | `/content/{id}` | `marketing.write` | Update a content item |
| GET | `/partners` | `partnerships.read` | List partners |
| POST | `/partners` | `partnerships.write` | Add a partner |
| DELETE | `/partners/{id}` | `partnerships.write` | Archive a partner |
| GET | `/partners/{id}` | `partnerships.read` | Partner with agreements and notes |
| PATCH | `/partners/{id}` | `partnerships.write` | Update a partner |
| POST | `/partners/{id}/agreements` | `partnerships.write` | Record an agreement |
| POST | `/partners/{id}/notes` | `partnerships.write` | Log a note, optionally moving the next follow-up |

### People

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/employees` | `hr.read` | List employees, without sensitive fields |
| POST | `/employees` | `hr.write` | Add an employee |
| GET | `/employees/{id}` | `hr.read` | Get an employee, without sensitive fields. Audited |
| PATCH | `/employees/{id}` | `hr.write` | Update an employee |
| GET | `/employees/{id}/sensitive` | `hr.sensitive` | Read encrypted fields. Audited |
| PUT | `/employees/{id}/sensitive` | `hr.sensitive` | Merge into encrypted fields. Audited by field name only |
| GET | `/leave` | `hr.read` | List leave requests |
| POST | `/leave` | `hr.write` | Record a leave request |
| POST | `/leave/{id}/decide` | `hr.write` | Approve or reject leave. Nobody can decide their own |

### Documents

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/documents` | `documents.read` | Documents the caller may open |
| POST | `/documents` | `documents.read` | Upload a document, at most 10 MB. Contents must match the file type |
| DELETE | `/documents/{id}` | `documents.read` | Archive a document |
| GET | `/documents/{id}` | `documents.read` | Document details and versions |
| PATCH | `/documents/{id}` | `documents.read` | Update details and access |
| POST | `/documents/{id}/ai-approval` | `documents.approve` | Approve or withdraw a document for AI. HR documents are refused |
| GET | `/documents/{id}/download` | `documents.read` | Download the current or a chosen version. Audited |
| POST | `/documents/{id}/reindex` | `documents.read` | Run embedding again for the current version |
| POST | `/documents/{id}/versions` | `documents.read` | Upload a new version. This withdraws AI approval |
| GET | `/documents/search` | `documents.read` | Search with citations, limited to documents the caller may open |

### Agents and voice

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/agents` | `agents.use` | The agents, each with only the tools the caller could trigger |
| PATCH | `/agents/{key}` | `agents.manage` | Change an agent's instructions, model, level, limits or status. Audited. Its tools are fixed in code |
| POST | `/agents/{key}/runs` | `agents.use` | Ask an agent. Fails with 503 if OPENAI_API_KEY is not set |
| GET | `/agents/runs` | `agents.use` | Run history. Your own by default. all=true needs agents.manage, and leaves out the words of other people's runs |
| POST | `/agents/tool-calls/{id}/confirm` | `agents.use` | Confirm or cancel an action requested by voice. Only the person whose run it is |
| POST | `/voice/speak` | `agents.use` | Text to speech. Returns audio/mpeg |
| POST | `/voice/transcribe` | `agents.use` | Speech to text. The audio is passed to OpenAI and not stored |

### Workflows

| Method | Path | Access | What it does |
|---|---|---|---|
| GET | `/workflows/runs` | `workflows.manage` | Workflow runs and whether the worker is alive |
| POST | `/workflows/runs/{id}/retry` | `workflows.manage` | Send a failed run through the queue again. Audited |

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
Done: Phases 1-8 (see docs/architecture/backend.md). Existing, tested: accounting.ts, rbac.ts, identity.ts, crm.ts, sales.ts, approvals.ts, ledger.ts, finance.ts, reports.ts, bank.ts, projects.ts, marketing.ts, partnerships.ts, people.ts, documents.ts, dashboard.ts, openai.ts, agent-registry.ts, agent-tools.ts, agent-runner.ts, workflows.ts, workflow-worker.ts, payment-gateways.ts.

## Rules added so far
- HR data: every people.ts function checks an hr.* permission itself. Agents get no hr.* permission and HR documents are never approved for AI or embedded.
- Agents read documents only through searchDocuments with forAgent: true.
- Agents reach data only through typed tools in agent-tools.ts. A financial or external tool is level 3, so it goes through approval, and anything that changes data needs a summarise function.
- OpenAI is reached only through openai.ts and embeddings.ts. A missing key raises a clear error; nothing is ever simulated.
- Workflow handlers change data only inside their transaction, so a retry cannot repeat a side effect. New events go through emitWorkflow.
- Never list documents or their text except through documentAccessFilter in documents.ts.
- postEntry in ledger.ts is the only way to reach the ledger. Database triggers refuse any change to a posted journal; never work around them.
- Financial figures on any screen come from reports.ts or posted journals, never from invoices or other documents.
- API money is a validated string (schemas.ts), calculated with Decimal and displayed with formatMoney. Never pass money through a JavaScript number.
- The person who requests an approval can never decide it, Super Admins included.
- Colours and radii live only in src/app/theme.css; components use semantic tokens. Colours for chart data are the exception, in src/app/chart-theme.css, so charts stay readable under any brand.
- To build a module, add its page and set built: true in src/lib/navigation.ts. Unbuilt modules show "Not built yet", never sample data.
- Run `npm run test:e2e:dev` as well as `npm run test:e2e`: Strict Mode bugs only appear in dev.
- Build every /api/v1 handler with secured() or publicRoute() from src/lib/server/api.ts; a test fails otherwise. New routes also go in docs/api/openapi.yaml.
- Every migration that creates a table must enable row level security on it; a test fails otherwise.
- Provider messages are never believed alone: check the signature or secret address, then confirm with the provider, then post through recordPayment. A repeat must never post twice.
- `npm test` and `npm run test:e2e` use a disposable local Postgres. Never point them at Supabase.
- Integration keys (OpenAI, payments, Google, SMTP, storage) are read with configValue() from integration-config.ts, never process.env directly, so keys saved in Admin → Integrations apply. Values saved there are encrypted and never returned to the browser.
- Email goes only through email.ts. Without SMTP nothing is sent and the link is shown to the admin instead. Notification emails are claimed before sending, so they go at most once.
- Uploaded files go through file-storage.ts (private S3-compatible bucket) when storage is set up, else into DocumentBlob.content.
- Merging CRM records archives the duplicate, never deletes it. Merging an organisation with invoices also needs finance.write.

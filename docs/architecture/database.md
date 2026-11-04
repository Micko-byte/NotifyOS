# Database

PostgreSQL on Supabase, through Prisma. `DATABASE_URL` is the pooled runtime connection, and `DIRECT_URL` is the direct connection used for migrations. The schema is `prisma/schema.prisma`.

## Tables so far
| Area | Tables |
|---|---|
| Identity | User, Role, Permission, UserRole, RolePermission, Invitation, RateLimitBucket, Notification |
| CRM | Organisation, Contact, Lead, Activity |
| Sales | Opportunity, Proposal, Quotation, QuotationItem, SalesTarget |
| Delivery | Project, Task, Milestone, TimeEntry, CostRate, CalendarEvent |
| Marketing and partners | Campaign, ContentItem, Partner, PartnerAgreement, PartnerNote |
| People | Employee, LeaveRequest |
| Documents | Document, DocumentRoleAccess, DocumentVersion, DocumentBlob, DocumentChunk |
| Finance | Currency, TaxRate, ExchangeRate, DocumentCounter, Invoice, InvoiceItem, Payment, Vendor, Expense, Account, AccountingPeriod, JournalEntry, JournalLine, Budget, BudgetLine, PaymentRequest, BankStatementLine, BankMatch, CompanySetting |
| Platform | ApprovalRequest, AuditLog, WebhookEvent |
| Agents and workflows | Agent, AgentRun, AgentToolCall, WorkflowRun |

## Conventions
- Primary keys are UUIDs, except reference tables keyed by a natural code (Currency, TaxRate).
- Money is `Decimal(18,2)`, tax rates are `Decimal(6,4)` and quantities are `Decimal(18,4)`. Floats are never used for money.
- CRM records are archived rather than deleted (`archivedAt`), so history and links survive.
- Business writes and their audit rows share a transaction.

## Rules enforced by the database
- Document text has a full-text index, created by hand in the `projects_people_documents` migration because Prisma cannot express one.
- Each deal has at most one project and one invoice (unique `opportunityId`).
- A record has at most one pending approval per action. This is a partial unique index created by hand in the `crm_and_sales` migration, because Prisma cannot express one.
- Document numbers, payments per provider reference, and webhook events per provider event are all unique.
- Posted journals cannot be changed or deleted, must balance, and every line is one-sided. Triggers and a check constraint in the `accounting` migration enforce this. See [finance](finance.md).
- Row level security is on for every table, with no policies. See [identity and security](identity-and-security.md).

## Making a migration
```bash
npx prisma migrate dev --name your_change
```
This needs an interactive terminal. Every migration that creates a table must also enable row level security on it; an integration test fails otherwise.

## Reference data
`npm run db:seed` adds roles, permissions, currencies, tax rates and a starting chart of accounts. It adds what is missing and never overwrites, so re-running it cannot undo a later configuration change. VAT at 16% is seeded as a starting value in the `TaxRate` table, and code always reads the rate from there.

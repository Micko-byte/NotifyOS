# CRM and sales

Services: `packages/services/src/crm.ts`, `sales.ts`, `approvals.ts`, `numbering.ts`, `reference-data.ts`.

## Winning a deal
Moving a deal to `WON` (`moveOpportunity`) runs one transaction. Either all of this happens, or none of it:
1. The deal becomes `WON` at 100%. A guarded update means two people winning at once produce one result.
2. The organisation becomes a client, and `clientSince` is set the first time.
3. A project is created. A unique key limits each deal to one project.
4. An invoice is created at `PENDING_APPROVAL`, with the next gap-free number. A unique key limits each deal to one invoice.
5. An approval request is created, and everyone who can decide it is notified except the requester.
6. An audit row records the links between them.

**Invoice lines:** they come from the deal's accepted quotation. If there is none, a single line uses the deal value and the default tax rate from the `TaxRate` table. If no default exists, the win fails with a clear message and nothing changes. Deal values exclude tax.

**After winning:** a won deal cannot move or be edited, because the invoice was built from its figures. Corrections belong in Finance. A lost deal can be reopened, and losing one requires a reason.

## Approvals
`requestApproval` and `decideApproval` are generic, and each action registers a handler in `approvals.ts`. Phase 7 agents will use the same path for Level 3 actions.

- **Two permissions:** `approvals.decide` plus the action's own permission, such as `finance.approve` for `invoice.issue`.
- **Four-eyes:** the requester can never decide their own request. **This applies to Super Admins too**, so a single-person company cannot issue an invoice until a second approver exists. To relax this, change the one check in `decideApproval`.
- **Rejecting** needs a reason and returns the invoice to `DRAFT`, from where someone with `finance.write` can resubmit it.
- **One pending request per record** is enforced by a partial unique index in the database, not just in code.

**Not done until Phase 4:** approving sets the invoice to `ISSUED` but posts no journal, so issued invoices do not appear in financial reports yet. Phase 4 must post the receivable journal in `HANDLERS["invoice.issue"].apply`, and post one for any invoice issued before that. Payment terms are a fixed 30 days until company settings exist.

## Duplicate detection
Checks run when a record is created or edited. A likely duplicate returns `409 duplicate` with its matches, and the form offers "Create anyway". Overrides are recorded in the audit log.

| Compared | How |
|---|---|
| Company name | Lower case, without punctuation or suffixes such as Ltd, Limited, PLC |
| Domain | Host only, so `https://www.acme.co.ke/about` matches `acme.co.ke` |
| Email | Lower case. A lead's or organisation's check also suggests the company whose domain matches, unless it is a free provider such as Gmail |
| Phone | Kenyan numbers in any form become `2547XXXXXXXX` |

Contacts are compared with other people only, because working at a company naturally means sharing its domain.

The Duplicates page lists existing records that share a key. **Merging is not built**, so clean-up means editing or archiving. Fuzzy matching is not built either: `Acme` and `Acme Kenya` are not treated as the same.

## Money
- API amounts are strings, validated by `schemas.ts`. A JSON number is rejected.
- Calculations use `Decimal`. Totals are always worked out on the server with `invoiceTotals`.
- `formatMoney` formats the decimal string directly, so display never passes through a float.
- Currencies are reported separately. There is no conversion until exchange rates arrive in Phase 4.

## Forecast
For each currency: open pipeline, weighted (value x probability), won this calendar quarter, projected (won + weighted) and progress against company-wide targets. Targets for an individual exist in the data model but are not shown in the forecast yet.

## Not built in this phase
- **Sending:** there is no email provider, so quotations and proposals are sent by hand and their status recorded. There are no PDFs either.
- **Editing a draft quotation:** delete it and create it again.
- **Projects screens:** the project is visible on the deal page. Screens arrive in Phase 5.
- **Later models:** Phase 3 added only what it uses. Each later phase adds its own tables and migration.
- **Workflows:** the BullMQ "new lead" and "opportunity won" workflows arrive in Phase 7. The win itself does not depend on Redis.

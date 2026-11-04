# Finance

Services: `packages/services/src/accounting.ts` (pure rules), `ledger.ts`, `finance.ts`, `reports.ts`, `bank.ts`.

## The ledger
`postEntry` in `ledger.ts` is the only way anything reaches the ledger. It runs in the caller's transaction, so a document and its journal commit together or not at all.

**Base currency:** journal lines are always in KES. An entry also records the source document's currency and rate.

**Immutability is enforced by the database**, through triggers in the `accounting` migration, so a bug in the application cannot break it:
- A posted entry cannot be updated or deleted.
- Lines of a posted entry cannot be added, changed, removed or moved.
- An entry must be created as a draft. Moving it to `POSTED` fails unless it has at least two lines and debits equal credits.
- A check constraint makes every line exactly one-sided.

**Corrections are reversals:** `reverseEntry` posts a new journal with the lines swapped and leaves the original untouched. Each journal can be reversed once (unique `reversesId`), and a reversal cannot be reversed. Journals from invoices, payments and expenses are reversed through those documents, so a document and the ledger cannot disagree.

## Periods
Periods are calendar months, created the first time something uses them. Posting takes a shared lock on the period row until it commits, so locking a month waits for postings in progress and nothing can slip in afterwards. A journal in a locked month can still be corrected by a reversal dated in an open month. Unlocking needs a reason, which goes in the audit log.

## What each document posts
| Event | Debit | Credit |
|---|---|---|
| Invoice approved | Accounts receivable | Sales revenue, VAT payable |
| Payment received | Bank | Accounts receivable; exchange gain, or exchange loss on the debit side |
| Expense, unpaid | Expense or asset, VAT recoverable | Accounts payable |
| Expense, paid | Expense or asset, VAT recoverable | Bank |
| Expense paid later | Accounts payable | Bank; exchange difference either way |

An invoice is issued only if its journal posts, in the same transaction as the approval. If the period is locked or a rate is missing, the approval fails with a clear message and stays pending.

`npm run finance:backfill` posts journals for invoices issued before posting existed. It is safe to re-run.

## Multi-currency
- Rates are entered by hand as KES per unit, effective from a date. **No rate provider is connected.**
- A document uses the newest rate on or before its date. With no rate it refuses to post rather than guessing.
- Posted documents keep the rate they used, so changing a rate only affects later documents.
- Settling at a different rate books a realised gain or loss to `4900`. The final payment clears whatever remains, so rounding never strands cents on a receivable.
- **Not built:** revaluing open foreign balances at period end, so unrealised gains and losses are not reported.
- Manual journals are in KES only. Bank reconciliation compares KES amounts, so a bank account held in a foreign currency cannot be reconciled properly yet.

## Reports
All reports are computed live from posted journals, in KES. Nothing is cached or stored, and drafts are excluded.
- **Trial balance** to a date.
- **Profit and loss** for a period.
- **Balance sheet** at a date. Earnings are computed from all revenue and expenses to date and shown within equity. There is no year-end closing journal.
- **Cash flow** uses the direct method. Each cash movement is classified by the `cashFlowCategory` of the other accounts on the same journal. Closing cash ties to the bank and cash balances.
- **Budget against actual** for a budget's period. A positive variance is always good news.

## Bank reconciliation
- Statements are imported as CSV: date, description, amount, reference. Money in is positive. Import is all or nothing, and rows already imported are skipped.
- Each statement line suggests posted journal lines of the same amount. A match needs equal amounts on the same account.
- Matches live in `BankMatch`, because posted lines cannot change. A matched journal cannot be reversed until it is unmatched.
- **Not built:** matching one statement line to several journals, automatic matching, or a formal closed reconciliation with a statement balance. Bank feeds are not connected.

## Permissions
| Action | Permission |
|---|---|
| Read anything in Finance | `finance.read` |
| Journals, invoices, payments, expenses, vendors, accounts, budgets, bank, exchange rates | `finance.write` |
| Lock or unlock periods, tax rates, payment terms | `finance.approve` |
| Approve an invoice | `approvals.decide` and `finance.approve`, and not the requester |

## Paystack and M-Pesa
See Payments in `backend.md`. A provider's message is checked, confirmed with the provider, and only then posted through `recordPayment`.

## Other limits
- **No separation of duties on manual journals or payments:** anyone with `finance.write` can post them alone. Only invoices go through approval.
- **No credit notes:** void and re-issue instead, which only works before any payment.
- **One invoice, one currency, one payment currency:** a payment must be in the invoice's currency.
- **No tax returns:** VAT is tracked in `1200` and `2100`, but no VAT return is produced. Tax rates and the starting chart of accounts should be reviewed by your accountant.
- **Invoices are not sent:** there is no email provider or PDF yet.

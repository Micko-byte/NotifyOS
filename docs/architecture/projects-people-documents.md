# Projects, marketing, partnerships, people and documents

Services: `projects.ts`, `marketing.ts`, `partnerships.ts`, `people.ts`, `documents.ts`, `document-parsing.ts`, `embeddings.ts`.

## Projects and tasks
- Winning a deal creates a project, and its invoice is linked to that project. Projects can also be created directly.
- Tasks can belong to a project or stand alone. A task on a project also needs `projects.read`, so a task list can never reveal a project someone cannot open.
- People log their own time. Hours are stored as Decimal, and one person cannot log more than 24 hours in a day. Only the owner or someone with `projects.write` can delete an entry.

## Profitability
Available with both `projects.read` and `finance.read`.

| Figure | Source |
|---|---|
| Revenue | Revenue lines of posted invoice journals for the project. VAT is excluded. A voided invoice drops out because its journal is reversed |
| Direct costs | The expense-account line of posted expenses tagged to the project, excluding VAT |
| Labour | Hours x the person's hourly cost on that day. **This is a management estimate, not a ledger figure** |

Hours with no cost rate are counted and flagged, because they make profit look better than it is. Adding a rate later applies to earlier hours on or after its date.

Cost rates are close to pay, so only `finance.write` can see them. They never appear with time entries, and the audit log records that a rate changed but not the amount.

**Only KES:** revenue and costs come from the KES ledger, so foreign invoices count at the rate they were posted.

## Calendar
Combines task due dates, milestones, CRM follow-ups, published content, partner follow-ups and events, each only if the person's role can read that module. Events are private to their creator unless shared. **There is no sync with Google or Outlook.**

## Marketing and partnerships
- Campaign results come from real records: leads tagged with the campaign, the deals they became, and posted expenses tagged with it.
- The content calendar is a plan only. **Nothing is posted to any channel.**
- Partners have agreements, notes and follow-up dates. A note moves the follow-up only when given a date. **There are no automatic reminders until the Phase 7 workflows.**

## People
- Every function in `people.ts` checks an HR permission itself, as well as the route, so a future caller such as an agent cannot reach it by accident.
- No role but HR and Super Admin holds any `hr.*` permission, which a test enforces. `AI_SERVICE` holds none. `FOUNDER_DIRECTOR` must be granted HR explicitly.
- **Encrypted fields** (national ID, KRA PIN, NSSF, SHA, bank details, salary, emergency contact) are one AES-256-GCM blob using `ENCRYPTION_KEY`. They need `hr.sensitive`, are never included in normal reads, and each read is audited. Audit rows name the fields and never the values.
- **If `ENCRYPTION_KEY` is invalid**, sensitive fields cannot be saved or read and the screen says why. Everything else in People works.
- **If `ENCRYPTION_KEY` is lost or changed**, existing sensitive fields cannot be read. There is no key rotation yet, so back the key up securely.
- Nobody can decide their own leave, once an employee is linked to their user.
- **Not built:** employees requesting their own leave, leave balances, and payroll. HR records leave on someone's behalf.

## Documents
**Storage:** files are stored in Postgres (`DocumentBlob`), at most 10 MB each, because no object storage is configured. This keeps Notify OS working with database credentials alone, and access goes through the same permission checks. It will make database backups grow, so move to S3 or Supabase Storage if the library gets large. The file access is confined to `documents.ts`.

**Upload checks:** the extension must be on an allowlist, the contents must match it (magic bytes, or valid UTF-8 for text), and the name is cleaned. Downloads are always attachments, with `nosniff` and a sandbox policy, so an uploaded file cannot run in this site's origin. **There is no virus scanning.**

**Access:** one filter guards lists, pages, downloads, search and citations.
- `INTERNAL`: anyone with `documents.read`.
- `ROLES`: the chosen roles, the owner and Super Admins.
- HR documents: `hr.read` only.
- Someone without access gets "not found", so a guessed id reveals nothing.

**Versions:** every upload adds a version and old ones stay downloadable. Search reads only the current version.

**AI access:** agents use `searchDocuments` with `forAgent`, which sees only documents approved for AI, within the requesting person's own access. A new version withdraws approval, because what was approved has changed. HR documents can never be approved and are never sent for embedding.

## Search
| Format | Searchable | Citation |
|---|---|---|
| PDF | Yes | Document, version and page |
| Word (.docx), text, Markdown, CSV | Yes | Document, version and section |
| Excel, PowerPoint, images | No: stored only | |

**Scanned PDFs have no text, and there is no OCR**, so they store but do not search. They show as searchable with zero sections.

- **Keyword search** uses Postgres full-text search and always works.
- **Vector search** joins it when `OPENAI_API_KEY` is set, and the two are combined by rank. Until then the results say "Keyword search only". After adding the key, use "Try embedding again" on documents uploaded before it.
- Embeddings are stored as arrays and compared in the application, up to 5,000 sections per search. That is simple and works on any Postgres, but a large library should move to pgvector.
- **The real OpenAI call has not been run**, because no key is set. The request format and failure handling are tested against a stand-in, and the search logic against a test embedder.

# Executive dashboard

`packages/services/src/dashboard.ts`, shown at `/dashboard`, and available at `GET /api/v1/dashboard`.

## Where each figure comes from
| Figure | Source |
|---|---|
| Revenue, expenses, net profit | `profitAndLoss`, the same function as the Finance report |
| Cash and bank | Posted lines on cash and bank accounts |
| Payables | Posted lines on accounts payable |
| Receivables and ageing | Posted lines on accounts receivable, traced to each invoice |
| Monthly chart and closing cash | Posted lines grouped by month, in SQL, returned as exact decimal text |

Everything is calculated live, in KES. Nothing is stored, cached or estimated. Drafts, unapproved invoices and deals never count, and a reversal takes a figure back out. Tests check that each figure equals the report it should match.

**Sales figures are the exception.** They come from deals, which are not in the ledger, and the screen says so. Each currency stays separate because deals have no exchange rate.

## Receivables ageing
Each receivable line is traced to its invoice, directly or through a payment, and then placed by days past the due date. The total always equals the ledger's receivable balance. Anything that cannot be traced, such as an opening balance from a manual journal, is shown as unallocated and not aged. Foreign invoices are in KES at the rate they were posted, because the ledger has no period-end revaluation.

## Who sees what
`dashboard.read` opens the page. Each section also needs its own permission, and a section someone cannot read is never sent to their browser.

| Section | Permission |
|---|---|
| All financial figures and charts | `finance.read` |
| Sales | `sales.read` |
| Projects | `projects.read` |
| Approvals waiting | `approvals.decide` |
| My tasks | `tasks.read` |
| Campaigns | `marketing.read` |
| Partner follow-ups | `partnerships.read` |
| Leave waiting | `hr.read` |

So a project manager sees no company financial figures. To change this, change `executiveDashboard`.

## Charts
- Plotted numbers only position marks. Every figure a person reads is the server's exact decimal string.
- Each chart has hover details and a table of the same figures, for screen readers and anyone who prefers one.
- Colours are in `src/app/chart-theme.css` and pass the colour-blindness checks. They are separate from the brand because a greyscale theme cannot separate two series.

## Limits
- Periods are the four presets. There is no custom date range; the Finance reports have one.
- The monthly charts always show the last 12 months, whichever period is chosen for the headline figures.
- Dates are in UTC, so around midnight in Nairobi "today" can differ by three hours.
- There is no cash forecast, runway figure, or per-client profitability.

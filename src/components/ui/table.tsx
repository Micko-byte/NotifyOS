"use client"

import * as React from "react"
import { cn } from "cn"

/**
 * Copies each column heading onto its body cells as data-label, so globals.css can show every row as a labelled card on
 * phones. Explicit roles keep the table's meaning for screen readers once phone styles change how the cells display.
 */
function labelCells(table: HTMLTableElement) {
  table.setAttribute("role", "table")
  const headings = Array.from(table.querySelectorAll<HTMLTableCellElement>(":scope > thead > tr:last-child > th"))
  const labels: string[] = []
  for (const th of headings) {
    th.setAttribute("role", "columnheader")
    for (let span = 0; span < (th.colSpan || 1); span++) labels.push(th.textContent?.trim() ?? "")
  }
  for (const row of Array.from(table.rows)) {
    row.setAttribute("role", "row")
    if (row.parentElement?.tagName === "THEAD") continue
    let column = 0
    for (const cell of Array.from(row.cells)) {
      if (cell.tagName === "TD") cell.setAttribute("role", "cell")
      const label = labels[column] ?? ""
      if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label)
      column += cell.colSpan || 1
    }
  }
}

function Table({ className, ...props }: React.ComponentProps<"table">) {
  const ref = React.useRef<HTMLTableElement>(null)
  React.useEffect(() => {
    const table = ref.current
    if (!table) return
    labelCells(table)
    // Rows change after filtering, paging and live updates; only added or removed nodes matter, so labelling cannot loop.
    const observer = new MutationObserver(() => labelCells(table))
    observer.observe(table, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        ref={ref}
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}

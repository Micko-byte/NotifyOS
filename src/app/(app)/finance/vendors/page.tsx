import { listVendors } from "@services/finance";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { VendorDialog } from "../finance-forms";

export default async function VendorsPage() {
  const user = await requireUser("finance.read");
  const canWrite = hasPermission(user, "finance.write");
  const items = await listVendors(db);
  return (
    <>
      {canWrite && <div className="mb-4 flex justify-end"><VendorDialog /></div>}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Phone</TableHead><TableHead>KRA PIN</TableHead><TableHead>Expenses</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-medium">{row.name}</TableCell>
                <TableCell>{row.email}</TableCell>
                <TableCell>{row.phone}</TableCell>
                <TableCell>{row.taxPin}</TableCell>
                <TableCell>{row._count.expenses}</TableCell>
                <TableCell>{canWrite && <VendorDialog vendor={{ id: row.id, name: row.name, email: row.email, phone: row.phone, taxPin: row.taxPin, notes: row.notes }} />}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={6}>No vendors yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

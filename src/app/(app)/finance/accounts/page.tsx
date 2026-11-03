import Link from "next/link";
import { listAccounts } from "@services/finance";
import { hasPermission } from "@services/rbac";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewAccount, ToggleAccount } from "../finance-forms";

export default async function AccountsPage() {
  const user = await requireUser("finance.read");
  const canWrite = hasPermission(user, "finance.write");
  const accounts = await listAccounts(db);
  return (
    <>
      {canWrite && <div className="mb-4 flex justify-end"><NewAccount /></div>}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Cash flow</TableHead><TableHead>Notes</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {accounts.map((account) => (
              <TableRow key={account.id} data-testid={`account-${account.code}`}>
                <TableCell className="font-medium">{account.code}</TableCell>
                <TableCell><Link href={`/finance/journals?accountId=${account.id}`} className="underline-offset-2 hover:underline">{account.name}</Link></TableCell>
                <TableCell>{titleCase(account.type)}</TableCell>
                <TableCell>{titleCase(account.cashFlowCategory)}</TableCell>
                <TableCell className="space-x-1">
                  {account.isCash && <Badge>Cash or bank</Badge>}
                  {account.systemKey && <Badge variant="outline">System</Badge>}
                  {!account.active && <Badge variant="destructive">Inactive</Badge>}
                </TableCell>
                <TableCell>{canWrite && !account.systemKey && <ToggleAccount id={account.id} active={account.active} />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

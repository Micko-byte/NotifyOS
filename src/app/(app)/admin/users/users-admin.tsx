"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Field, PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client/api";

type UserRow = { id: string; email: string; name: string | null; status: string; mfaEnabled: boolean; lastLoginAt: string | null; roles: string[] };
type Pending = { id: string; email: string; purpose: string; expiresAt: string };

function RoleChoices({ roles, selected }: { roles: string[]; selected?: string[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {roles.map((role) => (
        <Label key={role} className="gap-2 text-xs font-normal">
          <Checkbox name="role" value={role} defaultChecked={selected?.includes(role)} /> {role}
        </Label>
      ))}
    </div>
  );
}

function statusVariant(status: string) {
  return status === "ACTIVE" ? "default" as const : status === "SUSPENDED" ? "destructive" as const : "outline" as const;
}

export function UsersAdmin({ currentUserId, users, roles, pending }: { currentUserId: string; users: UserRow[]; roles: string[]; pending: Pending[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  type Delivery = { email: string; link: string; emailed: boolean; reason?: string };
  const [link, setLink] = useState<{ email: string; url: string; emailed: boolean; reason?: string } | null>(null);
  const show = (result: Delivery) => setLink({ email: result.email, url: result.link, emailed: result.emailed, reason: result.reason });
  const [editing, setEditing] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  }

  const invite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    setLink(null);
    return run(async () => {
      const result = await api<Delivery>("/api/v1/invitations", {
        method: "POST",
        body: { email: form.get("email"), name: form.get("name") || undefined, roles: form.getAll("role") },
      });
      show(result);
      element.reset();
    });
  };

  const saveRoles = (event: FormEvent<HTMLFormElement>, userId: string) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    return run(async () => {
      await api(`/api/v1/users/${userId}/roles`, { method: "PUT", body: { roles: form.getAll("role") } });
      setEditing(null);
    });
  };

  return (
    <section className="space-y-6">
      <PageHeader title="Users & Permissions" description="Access is by invitation only. Roles decide what each person can open." />
      {error && <Alert>{error}</Alert>}

      <Card>
        <CardHeader><CardTitle>Invite a user</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={invite} className="max-w-2xl space-y-4" aria-label="Invite a user">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Email" name="email" type="email" required />
              <Field label="Name" name="name" />
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Roles</legend>
              <RoleChoices roles={roles} />
            </fieldset>
            <Button type="submit">Create invitation</Button>
            {link && (
              <Alert tone="info">
                {link.emailed
                  ? <>Emailed to {link.email}. If it doesn&apos;t arrive, send them this one-time link, shown only now: </>
                  : <>{link.reason ? `${link.reason}. ` : ""}Send this one-time link to {link.email}. It is only shown now: </>}
                <code data-testid="invite-link" className="break-all">{link.url}</code>
              </Alert>
            )}
          </form>
        </CardContent>
      </Card>

      {pending.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Open invitations</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {pending.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{i.email} <span className="text-muted-foreground">expires {new Date(i.expiresAt).toLocaleDateString()}</span></span>
                  <Button variant="outline" size="sm" onClick={() => run(() => api(`/api/v1/invitations/${i.id}`, { method: "DELETE" }))}>Revoke</Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow><TableHead>User</TableHead><TableHead>Status</TableHead><TableHead>Roles</TableHead><TableHead>Actions</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => (
              <TableRow key={u.id} data-testid={`user-${u.email}`} className="align-top">
                <TableCell>
                  <span className="font-medium">{u.email}</span>
                  <span className="block text-xs text-muted-foreground">{u.name}{u.mfaEnabled ? " · 2FA on" : ""}</span>
                </TableCell>
                <TableCell><Badge variant={statusVariant(u.status)}>{u.status}</Badge></TableCell>
                <TableCell>
                  <div className="flex max-w-xs flex-wrap gap-1">
                    {u.roles.map((role) => <Badge key={role} variant="outline">{role}</Badge>)}
                    {u.roles.length === 0 && <span className="text-xs text-muted-foreground">None</span>}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1.5">
                    <Dialog open={editing === u.id} onOpenChange={(open) => setEditing(open ? u.id : null)}>
                      <DialogTrigger asChild><Button variant="outline" size="sm">Edit roles</Button></DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Roles for {u.email}</DialogTitle>
                          <DialogDescription>Changes apply on this person&apos;s next request.</DialogDescription>
                        </DialogHeader>
                        <form onSubmit={(e) => saveRoles(e, u.id)} className="space-y-4">
                          <RoleChoices roles={roles} selected={u.roles} />
                          <DialogFooter><Button type="submit">Save roles</Button></DialogFooter>
                        </form>
                      </DialogContent>
                    </Dialog>
                    {u.id !== currentUserId && u.status === "ACTIVE" && <Button variant="outline" size="sm" onClick={() => run(() => api(`/api/v1/users/${u.id}/status`, { method: "PUT", body: { status: "SUSPENDED" } }))}>Suspend</Button>}
                    {u.id !== currentUserId && u.status === "SUSPENDED" && <Button variant="outline" size="sm" onClick={() => run(() => api(`/api/v1/users/${u.id}/status`, { method: "PUT", body: { status: "ACTIVE" } }))}>Reactivate</Button>}
                    {u.status === "ACTIVE" && u.id !== currentUserId && (
                      <Button variant="outline" size="sm" onClick={() => run(async () => {
                        show(await api<Delivery>(`/api/v1/users/${u.id}/password-reset`, { method: "POST" }));
                      })}>Password reset</Button>
                    )}
                    {u.mfaEnabled && u.id !== currentUserId && <Button variant="outline" size="sm" onClick={() => run(() => api(`/api/v1/users/${u.id}/mfa`, { method: "DELETE" }))}>Reset 2FA</Button>}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

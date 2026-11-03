"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Button, Field } from "@/components/ui";
import { api } from "@/lib/client/api";

type UserRow = { id: string; email: string; name: string | null; status: string; mfaEnabled: boolean; lastLoginAt: string | null; roles: string[] };
type Pending = { id: string; email: string; purpose: string; expiresAt: string };

export function UsersAdmin({ currentUserId, users, roles, pending }: { currentUserId: string; users: UserRow[]; roles: string[]; pending: Pending[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);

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
      const result = await api<{ email: string; link: string }>("/api/v1/invitations", {
        method: "POST",
        body: { email: form.get("email"), name: form.get("name") || undefined, roles: form.getAll("role") },
      });
      setLink({ email: result.email, url: result.link });
      element.reset();
    });
  };

  const saveRoles = (event: FormEvent<HTMLFormElement>, userId: string) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    return run(() => api(`/api/v1/users/${userId}/roles`, { method: "PUT", body: { roles: form.getAll("role") } }));
  };

  return (
    <section className="space-y-8">
      <h1 className="text-2xl font-semibold">Users</h1>
      {error && <Alert>{error}</Alert>}

      <form onSubmit={invite} className="max-w-xl space-y-3 rounded-lg border border-black/10 bg-white p-4">
        <h2 className="font-semibold">Invite a user</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Email" name="email" type="email" required />
          <Field label="Name" name="name" />
        </div>
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1 font-medium">Roles</legend>
          {roles.map((role) => <label key={role} className="flex items-center gap-1"><input type="checkbox" name="role" value={role} /> {role}</label>)}
        </fieldset>
        <Button type="submit">Create invitation</Button>
        {link && (
          <Alert tone="info">
            Send this one-time link to {link.email}. It is only shown now: <code data-testid="invite-link" className="break-all">{link.url}</code>
          </Alert>
        )}
      </form>

      {pending.length > 0 && (
        <div>
          <h2 className="mb-2 font-semibold">Open invitations</h2>
          <ul className="divide-y divide-black/10 rounded-lg border border-black/10 bg-white text-sm">
            {pending.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 p-3">
                <span>{i.email} <span className="text-muted">expires {new Date(i.expiresAt).toLocaleDateString()}</span></span>
                <Button variant="secondary" onClick={() => run(() => api(`/api/v1/invitations/${i.id}`, { method: "DELETE" }))}>Revoke</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-black/10 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="text-muted"><tr><th className="p-3">User</th><th className="p-3">Status</th><th className="p-3">Roles</th><th className="p-3">Actions</th></tr></thead>
          <tbody className="divide-y divide-black/10">
            {users.map((u) => (
              <tr key={u.id} data-testid={`user-${u.email}`} className="align-top">
                <td className="p-3">{u.email}<div className="text-muted">{u.name}{u.mfaEnabled ? " (2FA on)" : ""}</div></td>
                <td className="p-3">{u.status}</td>
                <td className="p-3">
                  <form onSubmit={(e) => saveRoles(e, u.id)} key={u.roles.join()} className="space-y-2">
                    <div className="flex max-w-sm flex-wrap gap-2">
                      {roles.map((role) => <label key={role} className="flex items-center gap-1 text-xs"><input type="checkbox" name="role" value={role} defaultChecked={u.roles.includes(role)} /> {role}</label>)}
                    </div>
                    <Button variant="secondary" type="submit">Save roles</Button>
                  </form>
                </td>
                <td className="space-y-2 p-3">
                  {u.id !== currentUserId && u.status === "ACTIVE" && <Button variant="secondary" onClick={() => run(() => api(`/api/v1/users/${u.id}/status`, { method: "PUT", body: { status: "SUSPENDED" } }))}>Suspend</Button>}
                  {u.id !== currentUserId && u.status === "SUSPENDED" && <Button variant="secondary" onClick={() => run(() => api(`/api/v1/users/${u.id}/status`, { method: "PUT", body: { status: "ACTIVE" } }))}>Reactivate</Button>}
                  {u.status === "ACTIVE" && u.id !== currentUserId && (
                    <Button variant="secondary" onClick={() => run(async () => {
                      const result = await api<{ link: string }>(`/api/v1/users/${u.id}/password-reset`, { method: "POST" });
                      setLink({ email: u.email, url: result.link });
                    })}>Password reset link</Button>
                  )}
                  {u.mfaEnabled && u.id !== currentUserId && <Button variant="secondary" onClick={() => run(() => api(`/api/v1/users/${u.id}/mfa`, { method: "DELETE" }))}>Reset 2FA</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

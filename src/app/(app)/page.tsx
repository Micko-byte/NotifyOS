import { requireUser } from "@/lib/server/session";

export default async function HomePage() {
  const user = await requireUser();
  return (
    <section>
      <h1 className="text-2xl font-semibold">Welcome{user.name ? `, ${user.name}` : ""}</h1>
      <p className="mt-2 text-sm text-muted">Signed in with: {user.roles.map((r) => r.name).join(", ") || "no roles yet"}.</p>
    </section>
  );
}

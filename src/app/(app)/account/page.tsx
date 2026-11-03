import { requireUser } from "@/lib/server/session";
import { AccountForms } from "./account-forms";

export default async function AccountPage() {
  const user = await requireUser();
  return (
    <section>
      <h1 className="mb-6 text-2xl font-semibold">Account</h1>
      <AccountForms mfaEnabled={user.mfaEnabled} />
    </section>
  );
}

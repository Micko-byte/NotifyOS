import { PageHeader } from "@/components/forms";
import { requireUser } from "@/lib/server/session";
import { AccountForms } from "./account-forms";

export default async function AccountPage() {
  const user = await requireUser();
  return (
    <section>
      <PageHeader title="Account" description={user.email} />
      <AccountForms mfaEnabled={user.mfaEnabled} />
    </section>
  );
}

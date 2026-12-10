import { emailConfigured } from "@services/email";
import { getPreferences } from "@services/preferences";
import { PageHeader } from "@/components/forms";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AccountForms } from "./account-forms";
import { EmailPreference } from "./email-preference";

export default async function AccountPage() {
  const user = await requireUser();
  const preferences = await getPreferences(db, user.id);
  return (
    <section>
      <PageHeader title="Account" description={user.email} />
      <AccountForms mfaEnabled={user.mfaEnabled} />
      <EmailPreference enabled={preferences.emailNotifications} emailAvailable={emailConfigured()} />
    </section>
  );
}

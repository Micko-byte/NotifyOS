import { AuthCard } from "@/components/ui";
import { InviteForm } from "./invite-form";

export default function InvitePage() {
  return (
    <AuthCard title="Set your password">
      <InviteForm />
    </AuthCard>
  );
}

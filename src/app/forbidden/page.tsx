import Link from "next/link";
import { AuthCard } from "@/components/forms";

export default function ForbiddenPage() {
  return (
    <AuthCard title="No access">
      <p className="text-sm text-muted-foreground">Your role does not include this page. Ask an administrator if you need it.</p>
      <Link href="/" className="mt-4 inline-block text-sm font-medium underline">Back to home</Link>
    </AuthCard>
  );
}

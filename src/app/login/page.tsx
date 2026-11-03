import { redirect } from "next/navigation";
import { googleConfigured } from "@/auth";
import { AuthCard } from "@/components/forms";
import { getCurrentUser } from "@/lib/server/session";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; setup?: string }> }) {
  if (await getCurrentUser()) redirect("/");
  const { error, setup } = await searchParams;
  return (
    <AuthCard title="Sign in">
      <LoginForm googleEnabled={googleConfigured()} initialError={error} justSetUp={setup === "1"} />
    </AuthCard>
  );
}

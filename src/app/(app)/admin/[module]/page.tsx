import { notFound } from "next/navigation";
import { ModulePlaceholder } from "@/components/shell/module-placeholder";
import { findNavItem } from "@/lib/navigation";
import { requireUser } from "@/lib/server/session";

export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  const { module: slug } = await params;
  const item = findNavItem(`/admin/${slug}`);
  if (!item || item.built) notFound();
  await requireUser(item.permission === "authenticated" ? undefined : item.permission);
  return <ModulePlaceholder item={item} />;
}

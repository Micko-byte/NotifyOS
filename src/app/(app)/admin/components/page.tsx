import { requireUser } from "@/lib/server/session";
import { PageHeader } from "@/components/forms";
import { ComponentGallery } from "./component-gallery";

export default async function ComponentsPage() {
  await requireUser("settings.manage");
  return (
    <section>
      <PageHeader title="Component Library" description="Every shared component in the Notify theme. All text and rows here are examples, not company data." />
      <ComponentGallery />
    </section>
  );
}

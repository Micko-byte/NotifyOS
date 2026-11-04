import { SectionNav } from "@/components/section-nav";

export function AiNav({ canManage }: { canManage: boolean }) {
  return (
    <SectionNav
      label="Sekani"
      items={[
        { href: "/ai", label: "Ask", exact: true },
        { href: "/ai/runs", label: "Run history" },
        ...(canManage ? [{ href: "/ai/agents", label: "Agents and usage" }] : []),
      ]}
    />
  );
}

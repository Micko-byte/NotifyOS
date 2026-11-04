import { cn } from "@/lib/utils";

/** Sekani's mark, used wherever the assistant speaks or is opened. */
export function SekaniMark({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground", className)}>
      S
    </span>
  );
}

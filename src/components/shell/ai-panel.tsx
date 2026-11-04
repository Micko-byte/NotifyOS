"use client";

import { AgentChat } from "@/components/agents/agent-chat";
import { SekaniMark } from "@/components/agents/sekani-mark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export function AiPanel() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" className="gap-2 rounded-full pl-1.5" aria-label="Ask Sekani">
          <SekaniMark className="size-6" />
          <span className="hidden md:inline">Ask Sekani</span>
        </Button>
      </SheetTrigger>
      <SheetContent className="flex flex-col gap-0 overflow-hidden rounded-3xl border data-[side=right]:inset-y-3 data-[side=right]:right-3 data-[side=right]:h-auto data-[side=right]:w-[calc(100%-1.5rem)] data-[side=right]:rounded-3xl data-[side=right]:border sm:data-[side=right]:max-w-md">
        <SheetHeader className="flex-row items-center gap-3 border-b p-4 pr-12">
          <SekaniMark className="size-10 text-sm" />
          <div className="min-w-0">
            <SheetTitle>Sekani</SheetTitle>
            <SheetDescription>Briefings and actions, within your own permissions.</SheetDescription>
          </div>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col p-4"><AgentChat /></div>
      </SheetContent>
    </Sheet>
  );
}

"use client";

import { Sparkles } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

/** The agents are built in Phase 7. Until then this says so rather than simulating a reply. */
export function AiPanel({ openAiConfigured }: { openAiConfigured: boolean }) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" className="gap-2" aria-label="Ask AI">
          <Sparkles className="size-4" />
          <span className="hidden md:inline">Ask AI</span>
        </Button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>AI command</SheetTitle>
          <SheetDescription>Ask the Notify agents for briefings and actions, within your own permissions.</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4">
          <Alert>
            <AlertTitle>Not available yet</AlertTitle>
            <AlertDescription>
              The agents are built in Phase 7, so nothing can be asked here yet.
              {!openAiConfigured && " OPENAI_API_KEY is also not set."}
            </AlertDescription>
          </Alert>
          <Textarea aria-label="Message to the AI agents" placeholder="Ask anything..." disabled />
          <Button className="w-full" disabled>Send</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

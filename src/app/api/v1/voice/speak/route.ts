import { z } from "zod";
import { MAX_SPEECH_CHARS, speakText } from "@services/openai";
import { secured } from "@/lib/server/api";

const body = z.object({ text: z.string().trim().min(1).max(MAX_SPEECH_CHARS) });

export const POST = secured({ permission: "agents.use", body, rateLimit: { limit: 60, windowSeconds: 60 } }, async ({ body }) => {
  const audio = await speakText(body.text);
  return new Response(audio as BodyInit, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
});

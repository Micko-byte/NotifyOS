import { AppError, badRequest } from "@services/errors";
import { MAX_AUDIO_BYTES, transcribeAudio } from "@services/openai";
import { secured } from "@/lib/server/api";

// The audio passes straight through to OpenAI and is not stored here.
export const POST = secured({ permission: "agents.use", rateLimit: { limit: 60, windowSeconds: 60 } }, async ({ req }) => {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_AUDIO_BYTES + 1024 * 1024) throw new AppError("too_large", 413, "Recordings can be at most 10 MB");
  if (!req.headers.get("content-type")?.includes("multipart/form-data")) throw badRequest("Send the recording as a multipart form");
  const form = await req.formData().catch(() => { throw badRequest("The recording could not be read"); });
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Send a recording");
  return transcribeAudio(new Uint8Array(await file.arrayBuffer()), file.type);
});

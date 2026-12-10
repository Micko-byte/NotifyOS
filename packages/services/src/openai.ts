import Decimal from "decimal.js";
import { AppError, notConfigured } from "./errors";
import { configValue } from "./integration-config";

/**
 * The only module that talks to OpenAI for agents and voice. With no key it raises, so a reply is never simulated.
 * Error bodies are never read into messages or logs, because a provider's error can echo the request.
 */
export const openAiConfigured = () => Boolean(configValue("OPENAI_API_KEY"));

export const OPENAI_MISSING = "OPENAI_API_KEY is not set, so the agents and voice are off. Add it in Admin → Integrations to turn them on";

const baseUrl = () => (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");

function apiKey() {
  const key = configValue("OPENAI_API_KEY");
  if (!key) throw notConfigured(OPENAI_MISSING);
  return key;
}

function providerError(status: number, what: string) {
  if (status === 401) return new AppError("openai_rejected", 502, "OpenAI refused the key. OPENAI_API_KEY is probably wrong");
  if (status === 429) return new AppError("openai_busy", 503, "OpenAI is rate limiting this account or its quota has run out. Try again later");
  return new AppError("openai_failed", 502, `OpenAI ${what} returned status ${status}`);
}

async function send(path: string, what: string, init: RequestInit, timeoutMs: number, fetcher: typeof fetch) {
  let response: Response;
  try {
    response = await fetcher(`${baseUrl()}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new AppError("openai_timeout", 504, `OpenAI ${what} took too long`);
    throw new AppError("openai_unreachable", 502, `OpenAI ${what} could not be reached`);
  }
  if (!response.ok) throw providerError(response.status, what);
  return response;
}

export type ResponseItem = Record<string, unknown>;
export type FunctionTool = { type: "function"; name: string; description: string; parameters: unknown; strict: false };
export type ModelRequest = { model: string; instructions: string; input: ResponseItem[]; tools: FunctionTool[] };
export type FunctionCall = { type: "function_call"; call_id: string; name: string; arguments: string };
export type ModelResponse = { output: ResponseItem[]; usage?: { input_tokens?: number; output_tokens?: number } };
export type ResponsesClient = (request: ModelRequest) => Promise<ModelResponse>;

/** store: false keeps conversations off OpenAI's side, so the encrypted reasoning has to be passed back on each turn. */
export function openAiResponses(fetcher: typeof fetch = fetch): ResponsesClient {
  return async (request) => {
    const response = await send("/responses", "responses", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey()}` },
      body: JSON.stringify({ ...request, store: false, include: ["reasoning.encrypted_content"] }),
    }, 90000, fetcher);
    return await response.json() as ModelResponse;
  };
}

export function outputText(response: ModelResponse) {
  return response.output
    .filter((item) => item.type === "message")
    .flatMap((item) => (item.content as { type: string; text?: string }[] | undefined) ?? [])
    .filter((part) => part.type === "output_text")
    .map((part) => part.text ?? "")
    .join("");
}

export const functionCalls = (response: ModelResponse) => response.output.filter((item) => item.type === "function_call") as unknown as FunctionCall[];

export const TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe";
export const SPEECH_MODEL = "gpt-4o-mini-tts";
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
export const MAX_SPEECH_CHARS = 4000;
const AUDIO_TYPES: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/mpeg": "mp3", "audio/wav": "wav" };

/** The browser's type can carry a codec, such as audio/webm;codecs=opus. Returns the file extension, or null if refused. */
export function audioExtension(type: string) {
  return AUDIO_TYPES[type.split(";")[0].trim().toLowerCase()] ?? null;
}

/** Audio goes straight to OpenAI and is not stored here. */
export async function transcribeAudio(bytes: Uint8Array, type: string, fetcher: typeof fetch = fetch) {
  const key = apiKey();
  const extension = audioExtension(type);
  if (!extension) throw new AppError("unsupported_media_type", 415, "That audio format is not supported");
  if (bytes.length === 0) throw new AppError("bad_request", 400, "The recording was empty");
  if (bytes.length > MAX_AUDIO_BYTES) throw new AppError("too_large", 413, "Recordings can be at most 10 MB");
  const form = new FormData();
  form.set("model", TRANSCRIBE_MODEL);
  form.set("file", new Blob([bytes as BlobPart], { type: type.split(";")[0] }), `speech.${extension}`);
  const response = await send("/audio/transcriptions", "transcription", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form }, 60000, fetcher);
  const json = await response.json() as { text?: string };
  return { text: (json.text ?? "").trim() };
}

export async function speakText(text: string, fetcher: typeof fetch = fetch) {
  const key = apiKey();
  const response = await send("/audio/speech", "speech", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: SPEECH_MODEL, voice: "alloy", input: text.slice(0, MAX_SPEECH_CHARS), response_format: "mp3" }),
  }, 60000, fetcher);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * USD per million tokens, from OpenAI's pricing page on 2026-11-03. Check it again when changing models. A model not listed
 * here records no cost rather than a guess. Cached input is not discounted, so a recorded cost can be slightly high.
 */
export const MODEL_PRICES: Record<string, { input: string; output: string }> = {
  "gpt-6.1-sol": { input: "2.00", output: "10.00" },
  "gpt-6.1-terra": { input: "1.00", output: "5.00" },
  "gpt-5.4-mini": { input: "0.75", output: "4.50" },
  "gpt-6-luna": { input: "0.10", output: "0.50" },
  "gpt-5.4-nano": { input: "0.20", output: "1.25" },
};

export function costOf(model: string, inputTokens: number, outputTokens: number): string | null {
  const price = MODEL_PRICES[model];
  if (!price) return null;
  return new Decimal(price.input).times(inputTokens).plus(new Decimal(price.output).times(outputTokens)).dividedBy(1000000).toFixed(6);
}

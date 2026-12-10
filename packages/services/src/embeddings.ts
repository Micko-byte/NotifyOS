import { AppError, notConfigured } from "./errors";
import { configValue } from "./integration-config";

export const EMBEDDING_MODEL = "text-embedding-3-small";
const BATCH_SIZE = 96;

export type Embedder = (texts: string[]) => Promise<number[][]>;

/** OPENAI_EMBEDDINGS=off turns vector search off while keeping the agents on, such as to control cost. */
export const embeddingsConfigured = () => Boolean(configValue("OPENAI_API_KEY")) && process.env.OPENAI_EMBEDDINGS !== "off";

/** Calls OpenAI directly. With no key it raises rather than returning anything, so nothing is ever simulated. */
export function openAiEmbedder(fetcher: typeof fetch = fetch): Embedder {
  return async (texts) => {
    const key = configValue("OPENAI_API_KEY");
    if (!key) throw notConfigured("OPENAI_API_KEY is not set, so vector search is off");
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const response = await fetcher("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: EMBEDDING_MODEL, input: texts.slice(i, i + BATCH_SIZE) }),
        signal: AbortSignal.timeout(60000),
      });
      // The status only: a provider's error body can echo request contents.
      if (!response.ok) throw new AppError("embedding_failed", 502, `OpenAI embeddings returned status ${response.status}`);
      const json = await response.json() as { data: { index: number; embedding: number[] }[] };
      const ordered = [...json.data].sort((a, b) => a.index - b.index);
      if (ordered.length !== Math.min(BATCH_SIZE, texts.length - i)) throw new AppError("embedding_failed", 502, "OpenAI embeddings returned the wrong number of results");
      vectors.push(...ordered.map((item) => item.embedding));
    }
    return vectors;
  };
}

export function cosineSimilarity(a: number[], b: number[]) {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

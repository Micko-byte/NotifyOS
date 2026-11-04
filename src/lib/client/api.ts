export class ApiError extends Error {
  constructor(public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export async function api<T = unknown>(url: string, init?: { method?: string; body?: unknown; form?: FormData }): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.form ?? (init?.body !== undefined ? JSON.stringify(init.body) : undefined),
  });
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(json?.error?.code ?? "error", json?.error?.message ?? "Something went wrong", json?.error?.details);
  return json.data as T;
}

/** The fields a validation error names, as readable lines. */
export function fieldErrors(error: unknown): string[] {
  if (!(error instanceof ApiError) || error.code !== "validation_failed") return [];
  const fields = (error.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors ?? {};
  return Object.entries(fields).map(([name, messages]) => `${name}: ${messages[0]}`);
}

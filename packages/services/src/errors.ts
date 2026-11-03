/** Errors safe to show to API clients. Anything else is reported as a generic 500. */
export class AppError extends Error {
  constructor(public code: string, public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError("bad_request", 400, message, details);
export const unauthenticated = (message = "Sign in required") => new AppError("unauthenticated", 401, message);
export const forbidden = (message = "You do not have permission to do this") => new AppError("forbidden", 403, message);
export const notFound = (message = "Not found") => new AppError("not_found", 404, message);
export const conflict = (message: string) => new AppError("conflict", 409, message);
export const rateLimited = (retryAfterSeconds: number) =>
  new AppError("rate_limited", 429, "Too many attempts. Try again later.", { retryAfterSeconds });
/** A required credential or setting is missing. The message names the variable, never its value. */
export const notConfigured = (message: string) => new AppError("not_configured", 503, message);

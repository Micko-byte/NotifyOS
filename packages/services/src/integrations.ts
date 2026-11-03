import { encryptionKeyValid } from "./secrets";

export type IntegrationStatus = {
  key: string;
  name: string;
  purpose: string;
  variables: string[];
  /** Whether values are present. This never reveals them, and does not prove they work. */
  configured: boolean;
  required: boolean;
  note?: string;
};

const present = (...names: string[]) => names.every((name) => Boolean(process.env[name]));

function entry(key: string, name: string, purpose: string, variables: string[], required = false, note?: string): IntegrationStatus {
  return { key, name, purpose, variables, required, note, configured: present(...variables) };
}

export function integrationStatuses(): IntegrationStatus[] {
  const encryption = entry("encryption", "Encryption key", "Encrypts MFA and integration secrets", ["ENCRYPTION_KEY"], true);
  if (!encryptionKeyValid()) {
    encryption.configured = false;
    encryption.note = "Must be exactly 32 bytes. Generate one with: openssl rand -base64 32";
  }
  return [
    entry("auth", "Session signing", "Signs and encrypts session cookies", ["AUTH_SECRET", "AUTH_URL"], true),
    encryption,
    entry("google", "Google sign-in", "Lets invited users sign in with Google", ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]),
    entry("openai", "OpenAI", "AI agents and voice (Phase 7)", ["OPENAI_API_KEY"]),
    entry("redis", "Redis", "Background workflows (Phase 7)", ["REDIS_URL"]),
    entry("paystack", "Paystack", "Card and bank payments (Phase 8)", ["PAYSTACK_SECRET_KEY"]),
    entry("mpesa", "M-Pesa", "Mobile money payments (Phase 8)", ["MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET"]),
    entry("sentry", "Sentry", "Error reporting (Phase 8)", ["SENTRY_DSN"]),
  ];
}

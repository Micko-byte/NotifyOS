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
    entry("openai", "OpenAI", "AI agents and voice", ["OPENAI_API_KEY"]),
    entry("redis", "Redis", "Background workflows", ["REDIS_URL"]),
    entry("paystack", "Paystack", "Card and bank payments on invoices", ["PAYSTACK_SECRET_KEY"], false, "Register <AUTH_URL>/api/v1/webhooks/paystack in the Paystack dashboard"),
    entry("mpesa", "M-Pesa", "Mobile money prompts on invoices", ["MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_PASSKEY", "MPESA_CALLBACK_TOKEN"], false, "MPESA_ENV chooses sandbox or production. Sandbox is the default"),
  ];
}

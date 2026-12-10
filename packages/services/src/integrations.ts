import { configSource, configValue, PLAIN_VARIABLES, type EditableVariable } from "./integration-config";
import { encryptionKeyValid } from "./secrets";

export type IntegrationField = {
  name: string;
  label: string;
  /** True for passwords and keys: the screen never shows them, only whether one is set. */
  secret: boolean;
  required: boolean;
  set: boolean;
  /** Where the value in use comes from. */
  source: "app" | "environment" | null;
  /** Only for settings that are not secret. */
  value?: string;
  placeholder?: string;
};

export type IntegrationStatus = {
  key: string;
  name: string;
  purpose: string;
  variables: string[];
  /** Whether every required value is present. This never reveals them, and does not prove they work. */
  configured: boolean;
  required: boolean;
  /** False for the keys that start the system: they can only be set in the server environment. */
  editable: boolean;
  fields: IntegrationField[];
  note?: string;
};

type FieldSpec = { name: string; label: string; optional?: boolean; placeholder?: string };

function entry(key: string, name: string, purpose: string, specs: FieldSpec[], options: { required?: boolean; editable?: boolean; note?: string } = {}): IntegrationStatus {
  const editable = options.editable ?? true;
  const fields = specs.map((spec): IntegrationField => {
    const plain = (PLAIN_VARIABLES as readonly string[]).includes(spec.name);
    const value = editable ? configValue(spec.name) : process.env[spec.name];
    return {
      name: spec.name, label: spec.label, secret: !plain, required: !spec.optional, set: Boolean(value), placeholder: spec.placeholder,
      source: editable ? configSource(spec.name as EditableVariable) : value ? "environment" : null,
      ...(plain && value ? { value } : {}),
    };
  });
  return {
    key, name, purpose, required: options.required ?? false, editable, fields, note: options.note,
    variables: specs.map((spec) => spec.name),
    configured: fields.every((field) => !field.required || field.set),
  };
}

export function integrationStatuses(): IntegrationStatus[] {
  const encryption = entry("encryption", "Encryption key", "Encrypts MFA and the keys saved on this screen", [{ name: "ENCRYPTION_KEY", label: "Encryption key" }], { required: true, editable: false });
  if (!encryptionKeyValid()) {
    encryption.configured = false;
    encryption.note = "Must be exactly 32 bytes. Generate one with: openssl rand -base64 32";
  }
  return [
    entry("auth", "Session signing", "Signs and encrypts session cookies", [{ name: "AUTH_SECRET", label: "Auth secret" }, { name: "AUTH_URL", label: "Public address" }], { required: true, editable: false }),
    encryption,
    entry("redis", "Redis", "Background workflows", [{ name: "REDIS_URL", label: "Redis address" }], { editable: false }),
    entry("email", "Email (SMTP)", "Sends invitations, password resets and notifications", [
      { name: "SMTP_HOST", label: "SMTP server", placeholder: "smtp.gmail.com" },
      { name: "SMTP_PORT", label: "Port", optional: true, placeholder: "587" },
      { name: "SMTP_USER", label: "Username", optional: true },
      { name: "SMTP_PASSWORD", label: "Password", optional: true },
      { name: "EMAIL_FROM", label: "Send from", placeholder: "Notify OS <ops@yourcompany.co.ke>" },
    ], { note: "Without email, invitation and reset links are shown to the admin to send by hand" }),
    entry("storage", "File storage", "Keeps uploaded documents out of the database", [
      { name: "STORAGE_ENDPOINT", label: "S3 endpoint", placeholder: "https://<project>.storage.supabase.co/storage/v1/s3" },
      { name: "STORAGE_REGION", label: "Region", optional: true, placeholder: "eu-central-1" },
      { name: "STORAGE_BUCKET", label: "Bucket (private)", placeholder: "documents" },
      { name: "STORAGE_ACCESS_KEY_ID", label: "Access key ID" },
      { name: "STORAGE_SECRET_ACCESS_KEY", label: "Secret access key" },
    ], { note: "Without it, files are stored in the database. Works with Supabase Storage, Cloudflare R2 and AWS S3" }),
    entry("google", "Google sign-in", "Lets invited users sign in with Google", [{ name: "GOOGLE_CLIENT_ID", label: "Client ID" }, { name: "GOOGLE_CLIENT_SECRET", label: "Client secret" }],
      { note: "Add <AUTH_URL>/api/auth/callback/google as an authorised redirect address in Google Cloud" }),
    entry("openai", "OpenAI", "Sekani, voice and smart document search", [{ name: "OPENAI_API_KEY", label: "API key" }]),
    entry("paystack", "Paystack", "Card and bank payments on invoices", [{ name: "PAYSTACK_SECRET_KEY", label: "Secret key" }],
      { note: "Register <AUTH_URL>/api/v1/webhooks/paystack in the Paystack dashboard" }),
    entry("mpesa", "M-Pesa", "Mobile money prompts on invoices", [
      { name: "MPESA_ENV", label: "Environment", optional: true, placeholder: "sandbox or production" },
      { name: "MPESA_CONSUMER_KEY", label: "Consumer key" },
      { name: "MPESA_CONSUMER_SECRET", label: "Consumer secret" },
      { name: "MPESA_SHORTCODE", label: "Shortcode" },
      { name: "MPESA_PASSKEY", label: "Passkey" },
      { name: "MPESA_CALLBACK_TOKEN", label: "Callback token" },
    ], { note: "Sandbox is the default until Environment is set to production" }),
  ];
}

import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { notConfigured } from "./errors";
import { configValue } from "./integration-config";

/**
 * Uploaded files go to S3-compatible storage when it is set up: Supabase Storage, Cloudflare R2, AWS S3 or similar.
 * Without it they stay in the database as before, which suits small installations. Files already stored either way keep
 * working; scripts/move-files-to-storage.ts copies older ones across.
 *
 * The bucket must be private. Files are only ever served through the app, after its access checks.
 */

const REQUIRED = ["STORAGE_ENDPOINT", "STORAGE_BUCKET", "STORAGE_ACCESS_KEY_ID", "STORAGE_SECRET_ACCESS_KEY"] as const;

export const storageConfigured = () => REQUIRED.every((name) => Boolean(configValue(name)));

let cached: { signature: string; client: S3Client } | null = null;

function client() {
  if (!storageConfigured()) throw notConfigured("File storage is not set up. Add the storage details in Admin → Integrations");
  const endpoint = configValue("STORAGE_ENDPOINT")!;
  const region = configValue("STORAGE_REGION") || "auto";
  const accessKeyId = configValue("STORAGE_ACCESS_KEY_ID")!;
  const secretAccessKey = configValue("STORAGE_SECRET_ACCESS_KEY")!;
  const signature = [endpoint, region, accessKeyId, secretAccessKey].join("|");
  if (cached?.signature !== signature) {
    cached = { signature, client: new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } }) };
  }
  return cached.client;
}

const bucket = () => configValue("STORAGE_BUCKET")!;

export const newStorageKey = (prefix: string) => `${prefix}/${randomUUID()}`;

export async function putFile(key: string, bytes: Uint8Array, contentType: string) {
  await client().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: bytes, ContentType: contentType }));
}

export async function getFile(key: string): Promise<Buffer> {
  const result = await client().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!result.Body) throw new Error("Stored file is empty");
  return Buffer.from(await result.Body.transformToByteArray());
}

/** Best effort: an orphaned object wastes a little space but never exposes anything, because the bucket is private. */
export async function deleteFile(key: string) {
  await client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key })).catch(() => undefined);
}

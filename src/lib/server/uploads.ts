import type { NextRequest } from "next/server";
import { MAX_DOCUMENT_BYTES } from "@services/document-parsing";
import { AppError, badRequest } from "@services/errors";

/** Refuses an oversized body from its declared length, before reading it. The file itself is checked again afterwards. */
export async function readUpload(req: NextRequest) {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_DOCUMENT_BYTES + 1024 * 1024) throw new AppError("too_large", 413, "Files can be at most 10 MB");
  if (!req.headers.get("content-type")?.includes("multipart/form-data")) throw badRequest("Send the file as a multipart form");
  const form = await req.formData().catch(() => { throw badRequest("The upload could not be read"); });
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a file");
  if (file.size > MAX_DOCUMENT_BYTES) throw new AppError("too_large", 413, "Files can be at most 10 MB");
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  return { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()), text, all: (name: string) => form.getAll(name).filter((value): value is string => typeof value === "string") };
}

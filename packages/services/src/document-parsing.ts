import { badRequest } from "./errors";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

type FileKind = { extension: string; mimeType: string; parser: "pdf" | "docx" | "text" | null };

const KINDS: FileKind[] = [
  { extension: "pdf", mimeType: "application/pdf", parser: "pdf" },
  { extension: "docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", parser: "docx" },
  { extension: "xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", parser: null },
  { extension: "pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", parser: null },
  { extension: "txt", mimeType: "text/plain", parser: "text" },
  { extension: "md", mimeType: "text/markdown", parser: "text" },
  { extension: "csv", mimeType: "text/csv", parser: "text" },
  { extension: "png", mimeType: "image/png", parser: null },
  { extension: "jpg", mimeType: "image/jpeg", parser: null },
  { extension: "jpeg", mimeType: "image/jpeg", parser: null },
];

export const ALLOWED_EXTENSIONS = KINDS.map((kind) => kind.extension);

const startsWith = (bytes: Uint8Array, signature: number[]) => signature.every((value, index) => bytes[index] === value);

function isUtf8Text(bytes: Uint8Array) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** The contents must match the extension, because the name and the browser's content type are both supplied by the client. */
export function validateUpload(filename: string, bytes: Uint8Array) {
  if (bytes.length === 0) throw badRequest("The file is empty");
  if (bytes.length > MAX_DOCUMENT_BYTES) throw badRequest("Files can be at most 10 MB");
  const safeName = filename.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f"]/g, "").trim().slice(0, 200);
  const extension = safeName.split(".").pop()?.toLowerCase() ?? "";
  const kind = KINDS.find((candidate) => candidate.extension === extension);
  if (!safeName.includes(".") || !kind) throw badRequest(`That file type is not allowed. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}`);

  const matches =
    kind.extension === "pdf" ? startsWith(bytes, [0x25, 0x50, 0x44, 0x46])
    : ["docx", "xlsx", "pptx"].includes(kind.extension) ? startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])
    : kind.extension === "png" ? startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])
    : kind.extension === "jpg" || kind.extension === "jpeg" ? startsWith(bytes, [0xff, 0xd8, 0xff])
    : isUtf8Text(bytes);
  if (!matches) throw badRequest(`This file's contents are not a valid .${kind.extension} file`);
  return { filename: safeName, mimeType: kind.mimeType, parser: kind.parser };
}

export type ParsedPage = { page: number | null; text: string };

/** Pulls out text with page numbers where the format has them. Raises on a corrupt file; the caller records that. */
export async function extractText(bytes: Uint8Array, parser: "pdf" | "docx" | "text"): Promise<ParsedPage[]> {
  if (parser === "text") return [{ page: null, text: new TextDecoder().decode(bytes) }];
  if (parser === "docx") {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return [{ page: null, text: result.value }];
  }
  const { extractText: extractPdf, getDocumentProxy } = await import("unpdf");
  const proxy = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractPdf(proxy, { mergePages: false });
  return (text as string[]).map((pageText, index) => ({ page: index + 1, text: pageText }));
}

const CHUNK_CHARS = 1200;
const OVERLAP_CHARS = 150;

/** Splits on paragraphs and sentences where it can. Overlap keeps a sentence findable when it crosses a boundary. */
export function chunkPages(pages: ParsedPage[]) {
  const chunks: { page: number | null; text: string }[] = [];
  for (const { page, text } of pages) {
    const clean = text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    let start = 0;
    while (start < clean.length) {
      let end = Math.min(start + CHUNK_CHARS, clean.length);
      if (end < clean.length) {
        const slice = clean.slice(start, end);
        const breakAt = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf(". "));
        if (breakAt > CHUNK_CHARS / 2) end = start + breakAt + 1;
      }
      const piece = clean.slice(start, end).trim();
      if (piece) chunks.push({ page, text: piece });
      if (end >= clean.length) break;
      start = Math.max(end - OVERLAP_CHARS, start + 1);
    }
  }
  return chunks;
}

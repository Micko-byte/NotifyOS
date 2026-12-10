import { createHash } from "node:crypto";
import type { DocumentVisibility, Prisma, PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { chunkPages, extractText, validateUpload } from "./document-parsing";
import { cosineSimilarity, embeddingsConfigured, openAiEmbedder, type Embedder } from "./embeddings";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { deleteFile, getFile, newStorageKey, putFile, storageConfigured } from "./file-storage";
import { hasPermission, type AuthUser } from "./rbac";

const person = { select: { email: true, name: true } } as const;

// ---- Access ----------------------------------------------------------------------------------------------------

/**
 * Who can see a document. The same filter guards lists, downloads, search and citations, so search cannot reveal what the
 * document page would refuse. HR documents need hr.read. A ROLES document needs one of its roles; its owner always keeps access.
 */
function accessFilter(user: AuthUser): Prisma.DocumentWhereInput {
  const conditions: Prisma.DocumentWhereInput[] = [];
  if (hasPermission(user, "hr.read")) conditions.push({ isHr: true });
  if (hasPermission(user, "documents.read")) {
    if (user.roles.some((role) => role.permissions.includes("*"))) conditions.push({ isHr: false });
    else {
      conditions.push({ isHr: false, visibility: "INTERNAL" });
      conditions.push({ isHr: false, ownerId: user.id });
      conditions.push({ isHr: false, visibility: "ROLES", roleAccess: { some: { role: { name: { in: user.roles.map((role) => role.name) } } } } });
    }
  }
  return conditions.length > 0 ? { archivedAt: null, OR: conditions } : { id: "00000000-0000-0000-0000-000000000000" };
}

/** Not found rather than forbidden, so a guess at an id reveals nothing about whether it exists. */
async function accessibleDocument(db: PrismaClient, user: AuthUser, id: string) {
  const document = await db.document.findFirst({ where: { id, ...accessFilter(user) } });
  if (!document) throw notFound("Document not found");
  return document;
}

function assertCanChange(user: AuthUser, document: { isHr: boolean }) {
  const permission = document.isHr ? "hr.write" : "documents.write";
  if (!hasPermission(user, permission)) throw forbidden();
}

// ---- Listing ---------------------------------------------------------------------------------------------------

export function listDocuments(db: PrismaClient, user: AuthUser) {
  return db.document.findMany({
    where: accessFilter(user), orderBy: { updatedAt: "desc" }, take: 300,
    select: {
      id: true, title: true, category: true, visibility: true, isHr: true, approvedForAi: true, updatedAt: true, owner: person,
      currentVersion: { select: { version: true, filename: true, size: true, parseStatus: true, embedStatus: true } },
    },
  });
}

export async function getDocument(db: PrismaClient, user: AuthUser, id: string) {
  await accessibleDocument(db, user, id);
  return db.document.findUniqueOrThrow({
    where: { id },
    select: {
      id: true, title: true, description: true, category: true, visibility: true, isHr: true, employeeId: true, approvedForAi: true, approvedForAiAt: true, ownerId: true, createdAt: true, updatedAt: true, currentVersionId: true,
      owner: person, roleAccess: { select: { role: { select: { id: true, name: true } } } },
      // The file contents live in DocumentBlob, so listing versions cannot load them.
      versions: {
        orderBy: { version: "desc" },
        select: { id: true, version: true, filename: true, size: true, sha256: true, parseStatus: true, parseError: true, embedStatus: true, embedError: true, createdAt: true, uploadedBy: person, _count: { select: { chunks: true } } },
      },
    },
  });
}

// ---- Upload and versions ---------------------------------------------------------------------------------------

type ParsedVersion = {
  /** Set once the file is in object storage; otherwise the bytes go in the database. */
  storageKey?: string;
  filename: string; mimeType: string; bytes: Uint8Array; sha256: string; parseStatus: "PARSED" | "UNSUPPORTED" | "FAILED"; parseError: string | null;
  chunks: { page: number | null; text: string }[];
};

async function parseUpload(filename: string, bytes: Uint8Array): Promise<ParsedVersion> {
  const valid = validateUpload(filename, bytes);
  const base = { filename: valid.filename, mimeType: valid.mimeType, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
  if (!valid.parser) return { ...base, parseStatus: "UNSUPPORTED", parseError: null, chunks: [] };
  try {
    return { ...base, parseStatus: "PARSED", parseError: null, chunks: chunkPages(await extractText(bytes, valid.parser)) };
  } catch {
    // The file is still stored and downloadable; it just cannot be searched. The parser's message can quote file contents.
    return { ...base, parseStatus: "FAILED", parseError: "The text could not be read from this file", chunks: [] };
  }
}

async function storeVersion(tx: Prisma.TransactionClient, documentId: string, version: number, parsed: ParsedVersion, userId: string) {
  const created = await tx.documentVersion.create({
    data: {
      documentId, version, filename: parsed.filename, mimeType: parsed.mimeType, size: parsed.bytes.length, sha256: parsed.sha256,
      parseStatus: parsed.parseStatus, parseError: parsed.parseError, uploadedById: userId,
      blob: { create: parsed.storageKey ? { storageKey: parsed.storageKey } : { content: Buffer.from(parsed.bytes) } },
    },
  });
  if (parsed.chunks.length > 0) {
    await tx.documentChunk.createMany({ data: parsed.chunks.map((chunk, ordinal) => ({ documentId, versionId: created.id, ordinal, page: chunk.page, text: chunk.text })) });
  }
  return created;
}

/**
 * Uploads the file to object storage before the database transaction, when storage is set up. If the transaction then
 * fails, the object is removed again; if that also fails it is only an unreferenced object in a private bucket.
 */
async function withStoredFile<T>(parsed: ParsedVersion, save: (parsed: ParsedVersion) => Promise<T>): Promise<T> {
  if (!storageConfigured()) return save(parsed);
  const storageKey = newStorageKey("documents");
  await putFile(storageKey, parsed.bytes, parsed.mimeType);
  try {
    return await save({ ...parsed, storageKey });
  } catch (error) {
    await deleteFile(storageKey);
    throw error;
  }
}

/** Best effort after the upload commits: a failure leaves the document stored and keyword-searchable, and says why. */
async function embedVersion(db: PrismaClient, versionId: string, embedder?: Embedder) {
  const chunks = await db.documentChunk.findMany({ where: { versionId }, orderBy: { ordinal: "asc" }, select: { id: true, text: true } });
  if (chunks.length === 0) return;
  if (!embedder && !embeddingsConfigured()) {
    await db.documentVersion.update({ where: { id: versionId }, data: { embedStatus: "NOT_CONFIGURED", embedError: null } });
    return;
  }
  try {
    const vectors = await (embedder ?? openAiEmbedder())(chunks.map((chunk) => chunk.text));
    await db.$transaction(chunks.map((chunk, index) => db.documentChunk.update({ where: { id: chunk.id }, data: { embedding: vectors[index] } })));
    await db.documentVersion.update({ where: { id: versionId }, data: { embedStatus: "DONE", embedError: null } });
  } catch (error) {
    await db.documentVersion.update({ where: { id: versionId }, data: { embedStatus: "FAILED", embedError: error instanceof Error ? error.message.slice(0, 300) : "Embedding failed" } });
  }
}

export async function uploadDocument(db: PrismaClient, actor: AuthUser, input: {
  filename: string; bytes: Uint8Array; title?: string | null; description?: string | null; category?: string | null;
  visibility?: DocumentVisibility; roleIds?: string[]; isHr?: boolean; employeeId?: string | null;
}, embedder?: Embedder) {
  const isHr = !!input.isHr || !!input.employeeId;
  assertCanChange(actor, { isHr });
  if (input.employeeId && !await db.employee.findUnique({ where: { id: input.employeeId }, select: { id: true } })) throw badRequest("That employee does not exist");
  const visibility = input.visibility ?? "INTERNAL";
  if (visibility === "ROLES" && !input.roleIds?.length && !isHr) throw badRequest("Choose at least one role, or make the document internal");
  const parsed = await parseUpload(input.filename, input.bytes);
  const document = await withStoredFile(parsed, (parsed) => db.$transaction(async (tx) => {
    const created = await tx.document.create({
      data: {
        title: input.title?.trim() || parsed.filename, description: input.description, category: input.category, visibility, isHr, employeeId: input.employeeId, ownerId: actor.id,
        roleAccess: visibility === "ROLES" ? { create: (input.roleIds ?? []).map((roleId) => ({ roleId })) } : undefined,
      },
    });
    const version = await storeVersion(tx, created.id, 1, parsed, actor.id);
    await tx.document.update({ where: { id: created.id }, data: { currentVersionId: version.id } });
    await audit(tx, { actorId: actor.id, action: "document.upload", entity: "Document", entityId: created.id, meta: { filename: parsed.filename, size: parsed.bytes.length, isHr } });
    return { document: created, versionId: version.id };
  }));
  // HR documents are never embedded: their text must not leave for a third party.
  if (!isHr) await embedVersion(db, document.versionId, embedder);
  return document.document;
}

/** A new version withdraws AI approval, because what was approved is no longer what the AI would read. */
export async function addVersion(db: PrismaClient, actor: AuthUser, id: string, input: { filename: string; bytes: Uint8Array }, embedder?: Embedder) {
  const document = await accessibleDocument(db, actor, id);
  assertCanChange(actor, document);
  const parsed = await parseUpload(input.filename, input.bytes);
  const versionId = await withStoredFile(parsed, (parsed) => db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const latest = await tx.documentVersion.aggregate({ where: { documentId: id }, _max: { version: true } });
    const nextVersion = (latest._max.version ?? 0) + 1;
    const version = await storeVersion(tx, id, nextVersion, parsed, actor.id);
    await tx.document.update({ where: { id }, data: { currentVersionId: version.id, approvedForAi: false, approvedForAiAt: null, approvedForAiBy: null } });
    await audit(tx, { actorId: actor.id, action: "document.version", entity: "Document", entityId: id, meta: { version: nextVersion, aiApprovalCleared: document.approvedForAi } });
    return version.id;
  }));
  if (!document.isHr) await embedVersion(db, versionId, embedder);
  return { versionId };
}

export async function updateDocument(db: PrismaClient, actor: AuthUser, id: string, input: { title?: string; description?: string | null; category?: string | null; visibility?: DocumentVisibility; roleIds?: string[] }) {
  const document = await accessibleDocument(db, actor, id);
  assertCanChange(actor, document);
  if (input.visibility === "ROLES" && !input.roleIds?.length) throw badRequest("Choose at least one role, or make the document internal");
  const { roleIds, ...fields } = input;
  await db.$transaction(async (tx) => {
    await tx.document.update({ where: { id }, data: fields });
    if (roleIds) {
      await tx.documentRoleAccess.deleteMany({ where: { documentId: id } });
      await tx.documentRoleAccess.createMany({ data: roleIds.map((roleId) => ({ documentId: id, roleId })) });
    }
    await audit(tx, { actorId: actor.id, action: "document.update", entity: "Document", entityId: id, meta: { fields: Object.keys(input) } });
  });
}

export async function archiveDocument(db: PrismaClient, actor: AuthUser, id: string) {
  const document = await accessibleDocument(db, actor, id);
  assertCanChange(actor, document);
  await db.$transaction(async (tx) => {
    await tx.document.update({ where: { id }, data: { archivedAt: new Date(), approvedForAi: false } });
    await audit(tx, { actorId: actor.id, action: "document.archive", entity: "Document", entityId: id });
  });
}

export async function setApprovedForAi(db: PrismaClient, actor: AuthUser, id: string, approved: boolean) {
  const document = await accessibleDocument(db, actor, id);
  if (!hasPermission(actor, "documents.approve")) throw forbidden();
  if (document.isHr && approved) throw conflict("HR documents can never be approved for AI");
  await db.$transaction(async (tx) => {
    await tx.document.update({ where: { id }, data: { approvedForAi: approved, approvedForAiAt: approved ? new Date() : null, approvedForAiBy: approved ? actor.id : null } });
    await audit(tx, { actorId: actor.id, action: approved ? "document.ai_approve" : "document.ai_revoke", entity: "Document", entityId: id });
  });
}

export async function downloadVersion(db: PrismaClient, actor: AuthUser, documentId: string, versionId?: string) {
  const document = await accessibleDocument(db, actor, documentId);
  const id = versionId ?? document.currentVersionId;
  const version = id ? await db.documentVersion.findFirst({ where: { id, documentId }, include: { blob: true } }) : null;
  if (!version?.blob) throw notFound("That version does not exist");
  await audit(db, { actorId: actor.id, action: "document.download", entity: "Document", entityId: documentId, meta: { version: version.version } });
  const content = version.blob.storageKey ? await getFile(version.blob.storageKey) : version.blob.content;
  if (!content) throw notFound("That file is missing");
  return { filename: version.filename, mimeType: version.mimeType, content };
}

/** Re-runs embedding for the current version, such as after OPENAI_API_KEY is added. */
export async function reindexDocument(db: PrismaClient, actor: AuthUser, id: string, embedder?: Embedder) {
  const document = await accessibleDocument(db, actor, id);
  assertCanChange(actor, document);
  if (document.isHr) throw conflict("HR documents are not embedded");
  if (!document.currentVersionId) throw conflict("This document has no file");
  await embedVersion(db, document.currentVersionId, embedder);
  return db.documentVersion.findUniqueOrThrow({ where: { id: document.currentVersionId }, select: { embedStatus: true, embedError: true } });
}

// ---- Search ----------------------------------------------------------------------------------------------------

export type Citation = { documentId: string; title: string; version: number; filename: string; page: number | null; chunk: number; snippet: string; score: number };

const MAX_VECTOR_CHUNKS = 5000;
const RRF_K = 60;

/**
 * Searches the current version of documents the person may open, and every result says where it came from. Keyword search
 * always runs. Vector search joins in when the embedder is available and chunks have vectors, and `mode` reports which ran.
 * With forAgent, only documents approved for AI count, and HR documents never do, whoever is asking.
 */
export async function searchDocuments(db: PrismaClient, user: AuthUser, input: { query: string; limit?: number; forAgent?: boolean }, embedder?: Embedder) {
  const limit = input.limit ?? 10;
  const allowed = await db.document.findMany({
    where: { ...accessFilter(user), ...(input.forAgent ? { approvedForAi: true, isHr: false } : {}), currentVersionId: { not: null } },
    select: { id: true, title: true, currentVersionId: true, currentVersion: { select: { version: true, filename: true } } },
    take: 5000,
  });
  const versionIds = allowed.map((document) => document.currentVersionId!);
  if (versionIds.length === 0) return { mode: "keyword" as const, results: [] as Citation[], notice: null as string | null };
  const documentOf = new Map(allowed.map((document) => [document.currentVersionId!, document]));

  const keyword = await db.$queryRaw<{ id: string; versionId: string; ordinal: number; page: number | null; snippet: string; rank: number }[]>`
    SELECT "id", "versionId", "ordinal", "page",
      ts_headline('english', "text", websearch_to_tsquery('english', ${input.query}), 'MaxWords=40, MinWords=15, StartSel=<<, StopSel=>>') AS snippet,
      ts_rank(to_tsvector('english', "text"), websearch_to_tsquery('english', ${input.query}))::float AS rank
    FROM "DocumentChunk"
    WHERE "versionId" = ANY(${versionIds}::uuid[]) AND to_tsvector('english', "text") @@ websearch_to_tsquery('english', ${input.query})
    ORDER BY rank DESC LIMIT 50`;

  const useVectors = !!embedder || embeddingsConfigured();
  let vectorRanked: { id: string; versionId: string; ordinal: number; page: number | null; text: string }[] = [];
  let notice: string | null = useVectors ? null : "Keyword search only: vector search needs OPENAI_API_KEY.";
  if (useVectors) {
    try {
      const [queryVector] = await (embedder ?? openAiEmbedder())([input.query]);
      const candidates = await db.$queryRaw<{ id: string; versionId: string; ordinal: number; page: number | null; text: string; embedding: number[] }[]>`
        SELECT "id", "versionId", "ordinal", "page", "text", "embedding" FROM "DocumentChunk"
        WHERE "versionId" = ANY(${versionIds}::uuid[]) AND cardinality("embedding") > 0 LIMIT ${MAX_VECTOR_CHUNKS}`;
      vectorRanked = candidates
        .map((chunk) => ({ chunk, similarity: cosineSimilarity(queryVector, chunk.embedding) }))
        .filter((item) => item.similarity > 0.2)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, 50)
        .map((item) => item.chunk);
      if (candidates.length === 0) notice = "Keyword search only: no documents have been embedded yet.";
    } catch {
      notice = "Vector search is unavailable right now, so these are keyword results.";
    }
  }

  // Reciprocal rank fusion: robust because it needs no comparable scores between the two searches.
  const merged = new Map<string, Citation>();
  const add = (rankIndex: number, chunk: { id: string; versionId: string; ordinal: number; page: number | null }, snippet: string) => {
    const document = documentOf.get(chunk.versionId)!;
    const existing = merged.get(chunk.id);
    const score = 1 / (RRF_K + rankIndex);
    if (existing) existing.score += score;
    else merged.set(chunk.id, { documentId: document.id, title: document.title, version: document.currentVersion!.version, filename: document.currentVersion!.filename, page: chunk.page, chunk: chunk.ordinal + 1, snippet, score });
  };
  keyword.forEach((chunk, index) => add(index, chunk, chunk.snippet));
  vectorRanked.forEach((chunk, index) => add(index, chunk, chunk.text.slice(0, 300)));
  const results = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  return { mode: vectorRanked.length > 0 ? "hybrid" as const : "keyword" as const, results, notice };
}

export { accessFilter as documentAccessFilter };

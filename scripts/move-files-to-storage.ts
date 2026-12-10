// `npm run storage:move`: copies document files still held in the database into the storage bucket, then frees the
// database copy. Set up file storage in Admin → Integrations (or the environment) first. Safe to run again: each file
// is uploaded and checked before its database copy is cleared, and files already moved are skipped.
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { getFile, newStorageKey, putFile, storageConfigured } from "../packages/services/src/file-storage";
import { refreshConfig } from "../packages/services/src/integration-config";

const db = new PrismaClient();

async function main() {
  await refreshConfig(db, true);
  if (!storageConfigured()) throw new Error("File storage is not set up. Add it in Admin → Integrations first");
  let moved = 0;
  for (;;) {
    const batch = await db.documentBlob.findMany({ where: { storageKey: null }, take: 20, include: { version: { select: { mimeType: true, sha256: true } } } });
    if (batch.length === 0) break;
    for (const blob of batch) {
      const key = newStorageKey("documents");
      await putFile(key, blob.content!, blob.version.mimeType);
      // Read it back and compare with the checksum taken at upload, before the database copy is cleared.
      const copy = await getFile(key);
      if (createHash("sha256").update(copy).digest("hex") !== blob.version.sha256) throw new Error(`Checksum mismatch for version ${blob.versionId}; nothing was cleared`);
      await db.documentBlob.update({ where: { versionId: blob.versionId }, data: { storageKey: key, content: null } });
      moved += 1;
    }
    console.log(`Moved ${moved} file(s) so far`);
  }
  console.log(`Done. ${moved} file(s) moved to the storage bucket.`);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Moving files failed"); process.exitCode = 1; }).finally(() => db.$disconnect());

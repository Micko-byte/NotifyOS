-- Email: each person can turn notification emails off, and each notification is emailed at most once.
ALTER TABLE "User" ADD COLUMN "emailNotifications" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Notification" ADD COLUMN "emailedAt" TIMESTAMP(3);

-- File storage: a file lives either in the database (content) or in the private storage bucket (storageKey).
ALTER TABLE "DocumentBlob" ALTER COLUMN "content" DROP NOT NULL;
ALTER TABLE "DocumentBlob" ADD COLUMN "storageKey" TEXT;
ALTER TABLE "DocumentBlob" ADD CONSTRAINT "DocumentBlob_content_or_storage" CHECK ("content" IS NOT NULL OR "storageKey" IS NOT NULL);

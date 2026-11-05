-- AlterTable
ALTER TABLE "ContentItem" ADD COLUMN "recurrence" TEXT;
ALTER TABLE "ContentItem" ADD COLUMN "recurrenceUntil" DATETIME;
ALTER TABLE "ContentItem" ADD COLUMN "recurrenceSourceId" TEXT;
ALTER TABLE "ContentItem" ADD COLUMN "recurrenceOccurrence" DATETIME;

-- CreateIndex
CREATE UNIQUE INDEX "ContentItem_recurrenceSourceId_recurrenceOccurrence_key" ON "ContentItem"("recurrenceSourceId", "recurrenceOccurrence");

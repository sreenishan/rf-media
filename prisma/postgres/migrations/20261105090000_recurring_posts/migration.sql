-- AlterTable
ALTER TABLE "ContentItem" ADD COLUMN "recurrence" TEXT,
ADD COLUMN "recurrenceUntil" TIMESTAMP(3),
ADD COLUMN "recurrenceSourceId" TEXT,
ADD COLUMN "recurrenceOccurrence" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "ContentItem_recurrenceSourceId_recurrenceOccurrence_key" ON "ContentItem"("recurrenceSourceId", "recurrenceOccurrence");

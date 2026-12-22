-- AlterEnum
ALTER TYPE "MessageStatus" ADD VALUE 'DISCARDED';

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "escalation_reason" TEXT,
ADD COLUMN     "external_post_id" TEXT,
ADD COLUMN     "last_intent" TEXT;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "ai_flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "ai_reasoning" TEXT,
ADD COLUMN     "ai_simulated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "processed_at" TIMESTAMP(3),
ADD COLUMN     "send_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "send_error" TEXT,
ADD COLUMN     "sent_by_id" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "messages_direction_processed_at_idx" ON "messages"("direction", "processed_at");

-- Messages that existed before the support agent are treated as already handled.
UPDATE "messages" SET "processed_at" = "created_at" WHERE "direction" = 'INBOUND';

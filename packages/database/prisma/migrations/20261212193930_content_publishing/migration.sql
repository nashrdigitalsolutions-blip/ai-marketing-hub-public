-- AlterTable
ALTER TABLE "post_publications" ADD COLUMN     "locked_at" TIMESTAMP(3),
ADD COLUMN     "media_container_id" TEXT;

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "ai_model" TEXT,
ADD COLUMN     "ai_simulated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ai_warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "approved_at" TIMESTAMP(3),
ADD COLUMN     "cta" TEXT,
ADD COLUMN     "extras" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "platform_captions" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "recurrence_group_id" TEXT,
ADD COLUMN     "recurrence_rule" TEXT,
ADD COLUMN     "target_audience" TEXT;

-- CreateIndex
CREATE INDEX "posts_organization_id_scheduled_at_idx" ON "posts"("organization_id", "scheduled_at");

-- CreateIndex
CREATE INDEX "posts_recurrence_group_id_idx" ON "posts"("recurrence_group_id");

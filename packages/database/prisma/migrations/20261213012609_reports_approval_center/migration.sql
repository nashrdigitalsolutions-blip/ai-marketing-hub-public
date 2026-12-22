-- CreateEnum
CREATE TYPE "ReportPeriod" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "edited_at" TIMESTAMP(3),
ADD COLUMN     "notified_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "marketing_reports" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "brand_id" TEXT,
    "scope" TEXT NOT NULL DEFAULT 'all',
    "period" "ReportPeriod" NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "title" TEXT NOT NULL,
    "headline" TEXT NOT NULL,
    "narrative" TEXT,
    "metrics" JSONB NOT NULL DEFAULT '{}',
    "highlights" JSONB NOT NULL DEFAULT '[]',
    "concerns" JSONB NOT NULL DEFAULT '[]',
    "actions" JSONB NOT NULL DEFAULT '[]',
    "sections" JSONB NOT NULL DEFAULT '{}',
    "generated_by" TEXT NOT NULL DEFAULT 'rules',
    "ai_model" TEXT,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "trigger" TEXT NOT NULL DEFAULT 'USER',
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "marketing_reports_organization_id_created_at_idx" ON "marketing_reports"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_reports_organization_id_scope_period_period_start_key" ON "marketing_reports"("organization_id", "scope", "period", "period_start");

-- CreateIndex
CREATE INDEX "approvals_status_expires_at_idx" ON "approvals"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "marketing_reports" ADD CONSTRAINT "marketing_reports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_reports" ADD CONSTRAINT "marketing_reports_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security on the new tenant table (same policy as every other table).
DO $$
BEGIN
  ALTER TABLE marketing_reports ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON marketing_reports;
  CREATE POLICY tenant_isolation ON marketing_reports
    USING (organization_id = current_setting('app.current_org_id', true))
    WITH CHECK (organization_id = current_setting('app.current_org_id', true));
END $$;

-- Requests that existed before approval notifications shipped count as already announced.
UPDATE approvals SET notified_at = created_at WHERE notified_at IS NULL;

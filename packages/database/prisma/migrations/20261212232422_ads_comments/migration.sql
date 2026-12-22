-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "ad_account_ref_id" TEXT,
ADD COLUMN     "ad_copy" JSONB,
ADD COLUMN     "analysis" JSONB,
ADD COLUMN     "analyzed_at" TIMESTAMP(3),
ADD COLUMN     "created_by_id" TEXT,
ADD COLUMN     "health_score" INTEGER;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "hidden_at" TIMESTAMP(3),
ADD COLUMN     "hidden_by" TEXT,
ADD COLUMN     "is_hidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "private_reply_at" TIMESTAMP(3),
ADD COLUMN     "private_reply_by_id" TEXT;

-- CreateTable
CREATE TABLE "ad_accounts" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "brand_id" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'PKR',
    "timezone" TEXT,
    "account_status" INTEGER NOT NULL DEFAULT 1,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "token_status" "TokenStatus" NOT NULL DEFAULT 'MISSING',
    "access_token_encrypted" TEXT,
    "token_expires_at" TIMESTAMP(3),
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "is_mock" BOOLEAN NOT NULL DEFAULT false,
    "last_synced_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ad_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ad_accounts_organization_id_brand_id_idx" ON "ad_accounts"("organization_id", "brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_accounts_organization_id_external_id_key" ON "ad_accounts"("organization_id", "external_id");

-- CreateIndex
CREATE INDEX "campaigns_ad_account_ref_id_idx" ON "campaigns"("ad_account_ref_id");

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_ad_account_ref_id_fkey" FOREIGN KEY ("ad_account_ref_id") REFERENCES "ad_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security on the new tenant table (same policy as every other table).
DO $$
BEGIN
  ALTER TABLE ad_accounts ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON ad_accounts;
  CREATE POLICY tenant_isolation ON ad_accounts
    USING (organization_id = current_setting('app.current_org_id', true))
    WITH CHECK (organization_id = current_setting('app.current_org_id', true));
END $$;

-- Existing campaigns: create one ad account record per Meta ad account they use, and link them.
INSERT INTO ad_accounts (id, organization_id, brand_id, external_id, name, currency, status, token_status, is_mock, last_synced_at, updated_at)
SELECT DISTINCT ON (c.organization_id, c.ad_account_id)
  'adacc_' || substr(md5(c.organization_id || ':' || c.ad_account_id), 1, 20),
  c.organization_id, c.brand_id, c.ad_account_id,
  CASE WHEN c.is_mock THEN 'Simulated ad account ' ELSE 'Ad account ' END || c.ad_account_id,
  c.currency, 'CONNECTED', CASE WHEN c.is_mock THEN 'VALID'::"TokenStatus" ELSE 'MISSING'::"TokenStatus" END,
  c.is_mock, c.last_synced_at, CURRENT_TIMESTAMP
FROM campaigns c
ORDER BY c.organization_id, c.ad_account_id, c.created_at
ON CONFLICT (organization_id, external_id) DO NOTHING;

UPDATE campaigns c SET ad_account_ref_id = a.id
FROM ad_accounts a
WHERE a.organization_id = c.organization_id AND a.external_id = c.ad_account_id AND c.ad_account_ref_id IS NULL;

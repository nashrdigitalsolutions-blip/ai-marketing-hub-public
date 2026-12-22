-- Row Level Security: defence in depth for tenant isolation.
--
-- The application connects as the table owner through Prisma and enforces
-- tenant scoping (organization_id) in its data-access layer. RLS is enabled on
-- every table WITHOUT permissive policies, so any other database role — for
-- example Supabase's `anon` and `authenticated` roles exposed through the
-- auto-generated REST API — is denied all access by default.
--
-- A tenant policy keyed on the `app.current_org_id` setting is also created so
-- a restricted role can be used later (`SET app.current_org_id = '<org id>'`).

DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'brands','social_accounts','products','product_inventory','posts','post_publications',
    'customers','conversations','messages','leads','sales_opportunities','campaigns','ad_metrics',
    'approvals','automation_workflows','automation_logs','ai_agent_settings','brand_knowledge',
    'audit_logs','users'
  ];
  all_tables text[] := tenant_tables || ARRAY['organizations','sessions'];
BEGIN
  FOREACH t IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;

  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (organization_id = current_setting(''app.current_org_id'', true)) WITH CHECK (organization_id = current_setting(''app.current_org_id'', true))',
      t
    );
  END LOOP;

  EXECUTE 'DROP POLICY IF EXISTS tenant_isolation ON organizations';
  EXECUTE 'CREATE POLICY tenant_isolation ON organizations USING (id = current_setting(''app.current_org_id'', true))';

  -- Supabase: make sure the public REST roles can never read raw tables.
  -- Scoped to the schema this app was migrated into (never other apps' schemas).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM anon', current_schema());
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM authenticated', current_schema());
  END IF;
END $$;

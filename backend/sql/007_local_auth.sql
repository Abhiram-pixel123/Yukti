ALTER TABLE profiles
    ADD COLUMN IF NOT EXISTS password_hash TEXT;

ALTER TABLE profiles
    DROP CONSTRAINT IF EXISTS profiles_password_hash_format_check;

ALTER TABLE profiles
    ADD CONSTRAINT profiles_password_hash_format_check
    CHECK (password_hash IS NULL OR password_hash LIKE 'scrypt$%');

DO $$
DECLARE
    policy_record RECORD;
BEGIN
    FOR policy_record IN
        SELECT * FROM (VALUES
            ('profiles', 'supabase_profiles_self_or_shop'),
            ('orders', 'supabase_orders_shop'),
            ('order_items', 'supabase_order_items_shop'),
            ('payments', 'supabase_payments_shop'),
            ('products', 'supabase_products_shop'),
            ('financial_entries', 'supabase_financial_entries_shop'),
            ('transmissions', 'supabase_transmissions_shop'),
            ('audit_log', 'supabase_audit_log_shop')
        ) AS legacy_policies(table_name, policy_name)
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', policy_record.policy_name, policy_record.table_name);
    END LOOP;
END
$$;

CREATE TABLE IF NOT EXISTS auth_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_active_idx
    ON auth_sessions (user_id, expires_at DESC)
    WHERE revoked_at IS NULL;

ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_auth_sessions_access ON auth_sessions;
CREATE POLICY tenant_auth_sessions_access ON auth_sessions
    USING (
        (
            token_hash = current_setting('app.session_hash', true)
            AND revoked_at IS NULL
            AND expires_at > NOW()
        )
        OR (
            user_id::text = current_setting('app.user_id', true)
            AND shop_id::text = current_setting('app.shop_id', true)
        )
    )
    WITH CHECK (
        user_id::text = current_setting('app.user_id', true)
        AND shop_id::text = current_setting('app.shop_id', true)
    );

CREATE OR REPLACE FUNCTION authenticate_profile(target_email TEXT)
RETURNS TABLE (
    user_id UUID,
    shop_id UUID,
    role_key TEXT,
    name TEXT,
    email TEXT,
    password_hash TEXT,
    preferred_language TEXT,
    consent_version TEXT,
    consent_accepted_at TIMESTAMPTZ
)
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT p.user_id, p.shop_id, p.role_key, p.name, p.email, p.password_hash,
           p.preferred_language, p.consent_version, p.consent_accepted_at
    FROM profiles AS p
    WHERE lower(p.email) = lower(target_email)
    LIMIT 1
$$;

REVOKE ALL ON FUNCTION authenticate_profile(TEXT) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yukti_app') THEN
        GRANT EXECUTE ON FUNCTION authenticate_profile(TEXT) TO yukti_app;
    END IF;
END
$$;

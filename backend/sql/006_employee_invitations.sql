ALTER TABLE restaurant_invites
    ADD COLUMN IF NOT EXISTS invited_name TEXT,
    ADD COLUMN IF NOT EXISTS invited_email TEXT,
    ADD COLUMN IF NOT EXISTS auth_user_id UUID,
    ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT 'code_only',
    ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

UPDATE restaurant_invites
SET revoked_at = NOW()
WHERE redeemed_at IS NULL
  AND invited_email IS NULL
  AND revoked_at IS NULL;

ALTER TABLE restaurant_invites
    DROP CONSTRAINT IF EXISTS restaurant_invites_role_key_check;

ALTER TABLE restaurant_invites
    DROP CONSTRAINT IF EXISTS restaurant_invites_delivery_status_check;

ALTER TABLE restaurant_invites
    ADD CONSTRAINT restaurant_invites_role_key_check
    CHECK (role_key IN ('owner', 'manager', 'waiter', 'kitchen'));

ALTER TABLE restaurant_invites
    ADD CONSTRAINT restaurant_invites_delivery_status_check
    CHECK (delivery_status IN ('code_only', 'email_pending', 'email_sent', 'failed'));

CREATE UNIQUE INDEX IF NOT EXISTS profiles_email_lower_uidx
    ON profiles (lower(email));

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_invites_active_email_uidx
    ON restaurant_invites (lower(invited_email))
    WHERE invited_email IS NOT NULL AND redeemed_at IS NULL AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION revoke_expired_invites_for_email(target_email TEXT)
RETURNS VOID
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    UPDATE restaurant_invites
    SET revoked_at = NOW()
    WHERE lower(invited_email) = lower(target_email)
      AND redeemed_at IS NULL
      AND revoked_at IS NULL
      AND expires_at <= NOW()
$$;

REVOKE ALL ON FUNCTION revoke_expired_invites_for_email(TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION email_has_yukti_profile(target_email TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1 FROM profiles WHERE lower(email) = lower(target_email)
    )
$$;

REVOKE ALL ON FUNCTION email_has_yukti_profile(TEXT) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yukti_app') THEN
        GRANT EXECUTE ON FUNCTION revoke_expired_invites_for_email(TEXT) TO yukti_app;
        GRANT EXECUTE ON FUNCTION email_has_yukti_profile(TEXT) TO yukti_app;
    END IF;
END
$$;

DROP POLICY IF EXISTS tenant_profiles_access ON profiles;
CREATE POLICY tenant_profiles_access ON profiles
    USING (
        shop_id::text = current_setting('app.shop_id', true)
        OR user_id::text = current_setting('app.user_id', true)
    )
    WITH CHECK (
        user_id::text = current_setting('app.user_id', true)
        AND shop_id::text = current_setting('app.shop_id', true)
    );

DROP POLICY IF EXISTS tenant_invites_access ON restaurant_invites;
CREATE POLICY tenant_invites_access ON restaurant_invites
    USING (
        shop_id::text = current_setting('app.shop_id', true)
        OR code_hash = current_setting('app.invite_hash', true)
        OR lower(invited_email) = lower(current_setting('app.user_email', true))
        OR auth_user_id::text = current_setting('app.user_id', true)
    )
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

UPDATE shop_roles
SET permissions = array_remove(permissions, 'team:invite')
WHERE key = 'manager';

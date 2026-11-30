CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS shops (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    business_type TEXT NOT NULL DEFAULT 'restaurant',
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shop_roles (
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    label TEXT NOT NULL,
    permissions TEXT[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (shop_id, key)
);

CREATE TABLE IF NOT EXISTS profiles (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    role_key TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    languages TEXT[] NOT NULL DEFAULT ARRAY['en', 'hi', 'te'],
    preferred_language TEXT NOT NULL DEFAULT 'en',
    consent_version TEXT,
    consent_accepted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (shop_id, role_key) REFERENCES shop_roles(shop_id, key)
);

CREATE TABLE IF NOT EXISTS channels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS channel_members (
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, user_id)
);

CREATE TABLE IF NOT EXISTS transmissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES profiles(user_id),
    audio_path TEXT,
    audio_expired_at TIMESTAMPTZ NOT NULL,
    duration NUMERIC(8,2) NOT NULL DEFAULT 0,
    transcript TEXT NOT NULL DEFAULT '',
    detected_language TEXT NOT NULL DEFAULT 'unknown',
    provider_used TEXT NOT NULL DEFAULT 'key_not_set',
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transmission_translations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transmission_id UUID NOT NULL REFERENCES transmissions(id) ON DELETE CASCADE,
    target_language TEXT NOT NULL,
    text TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'completed',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (transmission_id, target_language)
);

CREATE TABLE IF NOT EXISTS actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    transmission_id UUID REFERENCES transmissions(id) ON DELETE SET NULL,
    type TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    tier TEXT NOT NULL CHECK (tier IN ('Green', 'Amber', 'Red', 'Hold')),
    status TEXT NOT NULL CHECK (status IN ('applied', 'pending', 'approved', 'rejected', 'undone', 'held')),
    applied_by UUID REFERENCES profiles(user_id),
    undo_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    aliases TEXT[] NOT NULL DEFAULT '{}',
    stock_qty NUMERIC(12,3) NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'unit',
    low_threshold NUMERIC(12,3) NOT NULL DEFAULT 5,
    unit_price NUMERIC(12,2) NOT NULL,
    unit_cost NUMERIC(12,2),
    is_sample BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    reference_label TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('new', 'preparing', 'ready', 'served', 'paid')),
    total_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id),
    qty NUMERIC(12,3) NOT NULL,
    unit_price NUMERIC(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    action_id UUID REFERENCES actions(id) ON DELETE SET NULL,
    product_id UUID NOT NULL REFERENCES products(id),
    qty NUMERIC(12,3) NOT NULL,
    needed_by TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS financial_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('sale', 'expense')),
    category TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    entry_date DATE NOT NULL,
    note TEXT,
    source_type TEXT NOT NULL,
    source_id UUID NOT NULL,
    created_by UUID NOT NULL REFERENCES profiles(user_id),
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_type, source_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES profiles(user_id),
    event TEXT NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT NOT NULL,
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    status_code INT NOT NULL,
    response JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, endpoint, key)
);
INSERT INTO shops (id, name, business_type, timezone, config)
VALUES (
    '11111111-1111-1111-1111-111111111111',
    'Deccan Spice Kitchen (Sample data)',
    'restaurant',
    'Asia/Kolkata',
    '{"supported_languages": ["en", "hi", "te"], "allowed_units": ["plate", "kg", "cup", "unit"]}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO shop_roles (shop_id, key, label, permissions) VALUES
('11111111-1111-1111-1111-111111111111', 'owner', 'Owner', ARRAY['*']),
('11111111-1111-1111-1111-111111111111', 'manager', 'Manager', ARRAY['order:create', 'order:update', 'order:mark_paid', 'stock:manage', 'purchase:create', 'purchase:approve', 'team:invite', 'transmission:view']),
('11111111-1111-1111-1111-111111111111', 'kitchen', 'Kitchen', ARRAY['order:update', 'stock:alert']),
('11111111-1111-1111-1111-111111111111', 'waiter', 'Waiter', ARRAY['order:create'])
ON CONFLICT (shop_id, key) DO NOTHING;

INSERT INTO profiles (user_id, shop_id, role_key, name, email, preferred_language, consent_version, consent_accepted_at) VALUES
('22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111111', 'owner', 'Hasini', 'owner@yukti.local', 'en', 'v1', NOW()),
('22222222-2222-2222-2222-222222222202', '11111111-1111-1111-1111-111111111111', 'manager', 'Abhiram', 'manager@yukti.local', 'te', 'v1', NOW()),
('22222222-2222-2222-2222-222222222203', '11111111-1111-1111-1111-111111111111', 'kitchen', 'Rudra', 'kitchen@yukti.local', 'hi', 'v1', NOW()),
('22222222-2222-2222-2222-222222222204', '11111111-1111-1111-1111-111111111111', 'waiter', 'Ramesh', 'waiter@yukti.local', 'te', NULL, NULL)
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO channels (id, shop_id, name) VALUES
('33333333-3333-3333-3333-333333333301', '11111111-1111-1111-1111-111111111111', 'Counter ↔ Kitchen'),
('33333333-3333-3333-3333-333333333302', '11111111-1111-1111-1111-111111111111', 'Managers')
ON CONFLICT (id) DO NOTHING;

INSERT INTO channel_members (channel_id, user_id)
SELECT c.id, p.user_id FROM channels c CROSS JOIN profiles p
WHERE c.shop_id = '11111111-1111-1111-1111-111111111111'
ON CONFLICT (channel_id, user_id) DO NOTHING;

INSERT INTO products (id, shop_id, name, aliases, stock_qty, unit, low_threshold, unit_price, unit_cost, is_sample) VALUES
('44444444-4444-4444-4444-444444444401', '11111111-1111-1111-1111-111111111111', 'Chicken Biryani', ARRAY['biryani', 'dum biryani'], 35.000, 'plate', 10.000, 240.00, 110.00, TRUE),
('44444444-4444-4444-4444-444444444402', '11111111-1111-1111-1111-111111111111', 'Paneer', ARRAY['cottage cheese', 'paneer tikka'], 2.000, 'kg', 5.000, 210.00, 95.00, TRUE),
('44444444-4444-4444-4444-444444444403', '11111111-1111-1111-1111-111111111111', 'Butter Naan', ARRAY['naan', 'roti'], 60.000, 'unit', 15.000, 45.00, 15.00, TRUE),
('44444444-4444-4444-4444-444444444404', '11111111-1111-1111-1111-111111111111', 'Masala Chai', ARRAY['chai', 'tea'], 80.000, 'cup', 20.000, 25.00, 8.00, TRUE),
('44444444-4444-4444-4444-444444444405', '11111111-1111-1111-1111-111111111111', 'Basmati Rice', ARRAY['rice'], 18.000, 'kg', 10.000, 120.00, 75.00, TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO orders (id, shop_id, reference_label, status, total_amount, is_sample) VALUES
('55555555-5555-5555-5555-555555555501', '11111111-1111-1111-1111-111111111111', 'Table 2 (Sample data)', 'served', 525.00, TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO order_items (order_id, product_id, qty, unit_price)
SELECT '55555555-5555-5555-5555-555555555501', '44444444-4444-4444-4444-444444444401', 2.000, 240.00
WHERE NOT EXISTS (
    SELECT 1 FROM order_items WHERE order_id = '55555555-5555-5555-5555-555555555501' AND product_id = '44444444-4444-4444-4444-444444444401'
);

INSERT INTO order_items (order_id, product_id, qty, unit_price)
SELECT '55555555-5555-5555-5555-555555555501', '44444444-4444-4444-4444-444444444403', 1.000, 45.00
WHERE NOT EXISTS (
    SELECT 1 FROM order_items WHERE order_id = '55555555-5555-5555-5555-555555555501' AND product_id = '44444444-4444-4444-4444-444444444403'
);
CREATE TABLE IF NOT EXISTS restaurant_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    role_key TEXT NOT NULL CHECK (role_key IN ('manager', 'waiter', 'kitchen')),
    created_by UUID NOT NULL REFERENCES profiles(user_id),
    expires_at TIMESTAMPTZ NOT NULL,
    redeemed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    method TEXT NOT NULL CHECK (method IN ('cash', 'upi')),
    paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID NOT NULL REFERENCES profiles(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_ingredients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    ingredient_product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    quantity_per_item NUMERIC(12,3) NOT NULL CHECK (quantity_per_item > 0),
    UNIQUE (product_id, ingredient_product_id),
    CHECK (product_id <> ingredient_product_id)
);

UPDATE shop_roles SET permissions = ARRAY['order:create', 'order:update', 'order:mark_paid', 'stock:manage', 'purchase:create', 'purchase:approve', 'team:invite', 'transmission:view'] WHERE key = 'manager';
UPDATE shop_roles SET permissions = ARRAY['order:update', 'stock:alert'] WHERE key = 'kitchen';
UPDATE shop_roles SET permissions = ARRAY['order:create'] WHERE key = 'waiter';

CREATE INDEX IF NOT EXISTS orders_shop_created_idx ON orders(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS products_shop_name_idx ON products(shop_id, name);
CREATE INDEX IF NOT EXISTS transmissions_shop_created_idx ON transmissions(shop_id, created_at DESC);

DO $$
DECLARE
    app_pwd text := current_setting('app.yukti_app_password', true);
BEGIN
    IF app_pwd IS NULL OR app_pwd = '' THEN
        app_pwd := 'yukti_app_local_password';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yukti_app') THEN
        EXECUTE format('CREATE ROLE yukti_app LOGIN PASSWORD %L', app_pwd);
    ELSE
        IF current_setting('app.yukti_app_password', true) IS NOT NULL AND current_setting('app.yukti_app_password', true) <> '' THEN
            EXECUTE format('ALTER ROLE yukti_app WITH PASSWORD %L', app_pwd);
        END IF;
    END IF;
END
$$;

DO $$
BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO yukti_app', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO yukti_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO yukti_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO yukti_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO yukti_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO yukti_app;

DO $$
DECLARE
    table_name TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'shops', 'shop_roles', 'profiles', 'channels', 'channel_members', 'transmissions',
        'transmission_translations', 'actions', 'products', 'orders', 'order_items',
        'purchase_requests', 'financial_entries', 'audit_log', 'idempotency_keys',
        'restaurant_invites', 'payments', 'product_ingredients'
    ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    END LOOP;
END
$$;

DROP POLICY IF EXISTS tenant_shop_access ON shops;
CREATE POLICY tenant_shop_access ON shops
    USING (id::text = current_setting('app.shop_id', true))
    WITH CHECK (
        id::text = current_setting('app.shop_id', true)
        OR (current_setting('app.user_id', true) <> '' AND NOT EXISTS (
            SELECT 1 FROM profiles p WHERE p.user_id::text = current_setting('app.user_id', true)
        ))
    );

DROP POLICY IF EXISTS tenant_shop_roles_access ON shop_roles;
CREATE POLICY tenant_shop_roles_access ON shop_roles
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_profiles_access ON profiles;
CREATE POLICY tenant_profiles_access ON profiles
    USING (shop_id::text = current_setting('app.shop_id', true)
        OR user_id::text = current_setting('app.user_id', true)
        OR (current_setting('app.demo_role', true) <> '' AND role_key = current_setting('app.demo_role', true)))
    WITH CHECK (user_id::text = current_setting('app.user_id', true)
        AND shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_channels_access ON channels;
CREATE POLICY tenant_channels_access ON channels
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_channel_members_access ON channel_members;
CREATE POLICY tenant_channel_members_access ON channel_members
    USING (EXISTS (SELECT 1 FROM channels c WHERE c.id = channel_id AND c.shop_id::text = current_setting('app.shop_id', true)))
    WITH CHECK (EXISTS (SELECT 1 FROM channels c WHERE c.id = channel_id AND c.shop_id::text = current_setting('app.shop_id', true)));

DROP POLICY IF EXISTS tenant_transmissions_access ON transmissions;
CREATE POLICY tenant_transmissions_access ON transmissions
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS maintenance_transmissions_access ON transmissions;
CREATE POLICY maintenance_transmissions_access ON transmissions
    USING (current_setting('app.maintenance', true) = 'true')
    WITH CHECK (current_setting('app.maintenance', true) = 'true');

DROP POLICY IF EXISTS tenant_translations_access ON transmission_translations;
CREATE POLICY tenant_translations_access ON transmission_translations
    USING (EXISTS (SELECT 1 FROM transmissions t WHERE t.id = transmission_id AND t.shop_id::text = current_setting('app.shop_id', true)))
    WITH CHECK (EXISTS (SELECT 1 FROM transmissions t WHERE t.id = transmission_id AND t.shop_id::text = current_setting('app.shop_id', true)));

DROP POLICY IF EXISTS tenant_actions_access ON actions;
CREATE POLICY tenant_actions_access ON actions
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_products_access ON products;
CREATE POLICY tenant_products_access ON products
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_orders_access ON orders;
CREATE POLICY tenant_orders_access ON orders
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_order_items_access ON order_items;
CREATE POLICY tenant_order_items_access ON order_items
    USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND o.shop_id::text = current_setting('app.shop_id', true)))
    WITH CHECK (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND o.shop_id::text = current_setting('app.shop_id', true)));

DROP POLICY IF EXISTS tenant_purchase_requests_access ON purchase_requests;
CREATE POLICY tenant_purchase_requests_access ON purchase_requests
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_financial_entries_access ON financial_entries;
CREATE POLICY tenant_financial_entries_access ON financial_entries
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_audit_access ON audit_log;
CREATE POLICY tenant_audit_access ON audit_log
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS maintenance_audit_access ON audit_log;
CREATE POLICY maintenance_audit_access ON audit_log
    USING (current_setting('app.maintenance', true) = 'true')
    WITH CHECK (current_setting('app.maintenance', true) = 'true');

DROP POLICY IF EXISTS tenant_idempotency_access ON idempotency_keys;
CREATE POLICY tenant_idempotency_access ON idempotency_keys
    USING (shop_id::text = current_setting('app.shop_id', true) AND user_id::text = current_setting('app.user_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true) AND user_id::text = current_setting('app.user_id', true));

DROP POLICY IF EXISTS tenant_invites_access ON restaurant_invites;
CREATE POLICY tenant_invites_access ON restaurant_invites
    USING (shop_id::text = current_setting('app.shop_id', true)
        OR code_hash = current_setting('app.invite_hash', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_payments_access ON payments;
CREATE POLICY tenant_payments_access ON payments
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

DROP POLICY IF EXISTS tenant_product_ingredients_access ON product_ingredients;
CREATE POLICY tenant_product_ingredients_access ON product_ingredients
    USING (shop_id::text = current_setting('app.shop_id', true))
    WITH CHECK (shop_id::text = current_setting('app.shop_id', true));

ALTER TABLE orders ADD COLUMN IF NOT EXISTS special_instructions TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES profiles(user_id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS special_instructions TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES profiles(user_id);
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
DROP POLICY IF EXISTS tenant_shop_access ON shops;

CREATE POLICY tenant_shop_access ON shops
    USING (id::text = current_setting('app.shop_id', true))
    WITH CHECK (id::text = current_setting('app.shop_id', true));
CREATE TABLE IF NOT EXISTS demo_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    shop_id UUID NOT NULL UNIQUE REFERENCES shops(id) ON DELETE CASCADE,
    owner_user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    active_user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    ip_hash TEXT NOT NULL CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    last_reset_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS demo_sessions_active_ip_idx
    ON demo_sessions (ip_hash, expires_at)
    WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS demo_login_attempts (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    ip_hash TEXT NOT NULL CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS demo_login_attempts_ip_time_idx
    ON demo_login_attempts (ip_hash, attempted_at DESC);

ALTER TABLE demo_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE demo_login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_login_attempts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_sessions_access ON demo_sessions;
CREATE POLICY demo_sessions_access ON demo_sessions
    USING (
        current_setting('app.maintenance', true) = 'true'
        OR (
            token_hash = current_setting('app.session_hash', true)
            AND revoked_at IS NULL
            AND expires_at > NOW()
        )
    )
    WITH CHECK (
        current_setting('app.maintenance', true) = 'true'
        OR (
            token_hash = current_setting('app.session_hash', true)
            AND shop_id::text = current_setting('app.shop_id', true)
        )
    );

DROP POLICY IF EXISTS demo_login_attempts_maintenance ON demo_login_attempts;
CREATE POLICY demo_login_attempts_maintenance ON demo_login_attempts
    USING (current_setting('app.maintenance', true) = 'true')
    WITH CHECK (current_setting('app.maintenance', true) = 'true');

DROP POLICY IF EXISTS demo_shops_maintenance_delete ON shops;
CREATE POLICY demo_shops_maintenance_delete ON shops
    FOR DELETE
    USING (
        current_setting('app.maintenance', true) = 'true'
        AND config ->> 'public_demo' = 'true'
    );

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yukti_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON demo_sessions TO yukti_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON demo_login_attempts TO yukti_app;
        GRANT USAGE, SELECT ON SEQUENCE demo_login_attempts_id_seq TO yukti_app;
    END IF;
END
$$;

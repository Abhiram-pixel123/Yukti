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
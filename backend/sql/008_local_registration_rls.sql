DROP POLICY IF EXISTS tenant_shop_access ON shops;

CREATE POLICY tenant_shop_access ON shops
    USING (id::text = current_setting('app.shop_id', true))
    WITH CHECK (id::text = current_setting('app.shop_id', true));

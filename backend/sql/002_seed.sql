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
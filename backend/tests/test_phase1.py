import uuid
from typing import Optional
import pytest
from fastapi import Header, HTTPException
from fastapi.testclient import TestClient
from app.main import app
from app.security import get_current_user


_SEEDED_USER_IDS = {
    "owner": "22222222-2222-2222-2222-222222222201",
    "manager": "22222222-2222-2222-2222-222222222202",
    "kitchen": "22222222-2222-2222-2222-222222222203",
    "waiter": "22222222-2222-2222-2222-222222222204",
}


async def test_auth_from_seeded_role(x_demo_role: Optional[str] = Header(default=None)) -> dict:
    if not x_demo_role or x_demo_role not in _SEEDED_USER_IDS:
        raise HTTPException(status_code=401, detail="Test identity is required")
    from app.db import get_conn
    from app.tenant_context import request_shop_id, request_user_email, request_user_id

    user_id = _SEEDED_USER_IDS[x_demo_role]
    request_user_id.set(user_id)
    request_shop_id.set("11111111-1111-1111-1111-111111111111")
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM profiles WHERE user_id = %s", (user_id,))
            user = cur.fetchone()
    if not user:
        raise HTTPException(status_code=401, detail="Seeded test identity was not found")
    request_user_email.set(user["email"])
    return user


@pytest.fixture(autouse=True)
def install_test_role_identity():
    previous = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = test_auth_from_seeded_role
    yield
    if previous is None:
        app.dependency_overrides.pop(get_current_user, None)
    else:
        app.dependency_overrides[get_current_user] = previous

client = TestClient(app)

def test_health_boots_without_keys():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True


def test_local_auth_registration_activation_sessions_and_tenant_roles():
    import hashlib
    from app.db import get_conn
    from app.security import SESSION_COOKIE_NAME, verify_password
    from app.tenant_context import request_session_hash, request_shop_id, request_user_email, request_user_id
    role_override = app.dependency_overrides.pop(get_current_user, None)
    owner_client = TestClient(app)
    employee_clients = []
    restaurant_ids = []
    try:
        owner_email = f"auth-owner-{uuid.uuid4()}@yukti.test"
        owner_password = "Owner-passphrase-2026"
        owner_result = owner_client.post(
            "/auth/register",
            json={
                "name": "Local Auth Owner",
                "email": owner_email,
                "password": owner_password,
                "restaurant_name": "Self Hosted Auth Kitchen",
            },
        )
        assert owner_result.status_code == 200
        owner_shop_id = owner_result.json()["restaurant_id"]
        restaurant_ids.append((owner_result.json()["role"], owner_email, owner_shop_id))
        owner_cookie = owner_client.cookies.get(SESSION_COOKIE_NAME)
        assert owner_cookie and len(owner_cookie) == 43
        assert "httponly" in owner_result.headers["set-cookie"].lower()

        owner_profile = owner_client.get("/auth/me").json()
        owner_id = owner_profile["user_id"]
        assert owner_profile["role"] == "owner"
        assert owner_client.get("/auth/me", headers={"X-Demo-Role": "waiter"}).json()["role"] == "owner"
        assert owner_client.post(
            "/auth/register",
            json={
                "name": "Duplicate Owner",
                "email": owner_email.upper(),
                "password": owner_password,
                "restaurant_name": "Duplicate Restaurant",
            },
        ).status_code == 409

        token_hash = hashlib.sha256(owner_cookie.encode("ascii")).hexdigest()
        token_context = request_session_hash.set(token_hash)
        try:
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT token_hash FROM auth_sessions WHERE token_hash = %s", (token_hash,))
                    assert cur.fetchone()["token_hash"] == token_hash
                    cur.execute("SELECT * FROM authenticate_profile(%s)", (owner_email,))
                    profile = cur.fetchone()
                    assert profile["password_hash"] != owner_password
                    assert verify_password(owner_password, profile["password_hash"])
        finally:
            request_session_hash.reset(token_context)

        other_owner_email = f"other-owner-{uuid.uuid4()}@yukti.test"
        other_client = TestClient(app)
        other_result = other_client.post(
            "/auth/register",
            json={
                "name": "Other Restaurant Owner",
                "email": other_owner_email,
                "password": "Other-owner-passphrase-2026",
                "restaurant_name": "Other Auth Kitchen",
            },
        )
        assert other_result.status_code == 200
        other_shop_id = other_result.json()["restaurant_id"]
        restaurant_ids.append((other_result.json()["role"], other_owner_email, other_shop_id))
        other_user_id = other_client.get("/auth/me").json()["user_id"]
        for tenant_user_id, tenant_email, tenant_shop_id in (
            (owner_id, owner_email, owner_shop_id),
            (other_user_id, other_owner_email, other_shop_id),
        ):
            user_context = request_user_id.set(tenant_user_id)
            email_context = request_user_email.set(tenant_email)
            shop_context = request_shop_id.set(tenant_shop_id)
            try:
                with get_conn() as conn:
                    with conn.cursor() as cur:
                        cur.execute("SELECT id FROM shops ORDER BY id")
                        visible_shop_ids = {str(row["id"]) for row in cur.fetchall()}
                assert visible_shop_ids == {tenant_shop_id}
            finally:
                request_user_id.reset(user_context)
                request_user_email.reset(email_context)
                request_shop_id.reset(shop_context)

        other_user_context = request_user_id.set(other_user_id)
        other_email_context = request_user_email.set(other_owner_email)
        other_shop_context = request_shop_id.set(other_shop_id)
        try:
            with get_conn() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        cur.execute(
                            "INSERT INTO orders (shop_id, reference_label, status, total_amount) VALUES (%s, 'Private other tenant order', 'new', 100)",
                            (other_shop_id,),
                        )
        finally:
            request_user_id.reset(other_user_context)
            request_user_email.reset(other_email_context)
            request_shop_id.reset(other_shop_context)

        for employee_name, role, suffix in (
            ("Local Waiter", "waiter", "waiter"),
            ("Second Local Waiter", "waiter", "waiter-two"),
            ("Local Kitchen", "kitchen", "kitchen"),
        ):
            email = f"{suffix}-{uuid.uuid4()}@yukti.test"
            invite = owner_client.post(
                "/team/invites",
                json={"name": employee_name, "email": email, "role_key": role},
            )
            assert invite.status_code == 200
            code = invite.json()["join_code"]
            employee_client = TestClient(app)
            employee_clients.append(employee_client)
            assert employee_client.post(
                "/auth/activate",
                json={"email": f"wrong-{email}", "invite_code": code, "password": "Employee-passphrase-2026"},
            ).status_code == 403
            activation = employee_client.post(
                "/auth/activate",
                json={
                    "email": email,
                    "invite_code": code,
                    "password": "Employee-passphrase-2026",
                    "preferred_language": "te",
                },
            )
            assert activation.status_code == 200
            profile_response = employee_client.get("/auth/me")
            assert profile_response.status_code == 200
            assert profile_response.json()["role"] == role
            assert profile_response.json()["shop_id"] == owner_shop_id
            assert employee_client.post(
                "/auth/activate",
                json={"email": email, "invite_code": code, "password": "Employee-passphrase-2026"},
            ).status_code == 404
            assert employee_client.get("/team", headers={"X-Demo-Role": "owner"}).status_code == 403
            assert employee_client.post(
                "/team/invites",
                headers={"X-Demo-Role": "owner"},
                json={"name": "Unauthorized", "email": f"unauthorized-{uuid.uuid4()}@yukti.test", "role_key": "waiter"},
            ).status_code == 403
            dashboard = employee_client.get("/dashboard/summary")
            assert dashboard.status_code == 200
            assert all(order["reference_label"] != "Private other tenant order" for order in dashboard.json()["orders"])

            fresh_login = TestClient(app)
            assert fresh_login.post("/auth/login", json={"email": email.upper(), "password": "Employee-passphrase-2026"}).status_code == 200
            assert fresh_login.get("/auth/me").json()["role"] == role
            assert fresh_login.post("/auth/login", json={"email": email, "password": "incorrect-password"}).status_code == 401

        roster = owner_client.get("/team")
        assert roster.status_code == 200
        assert len(roster.json()["employees"]) == 4
        assert {employee["role_key"] for employee in roster.json()["employees"]} == {"owner", "waiter", "kitchen"}

        logout_client = employee_clients[0]
        assert logout_client.post("/auth/logout").status_code == 200
        assert logout_client.get("/auth/me").status_code == 401
    finally:
        for role, email, shop_id in restaurant_ids:
            owner_id = None
            user_context = request_user_id.set(None)
            email_context = request_user_email.set(email)
            shop_context = request_shop_id.set(shop_id)
            try:
                with get_conn() as conn:
                    with conn.cursor() as cur:
                        cur.execute("SELECT user_id FROM profiles WHERE lower(email) = %s", (email.lower(),))
                        profile = cur.fetchone()
                        if profile:
                            owner_id = str(profile["user_id"])
                request_user_id.set(owner_id)
                with get_conn() as conn:
                    with conn.transaction():
                        with conn.cursor() as cur:
                            cur.execute(
                                "DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE shop_id = %s)",
                                (shop_id,),
                            )
                            cur.execute("DELETE FROM shops WHERE id = %s", (shop_id,))
            finally:
                request_user_id.reset(user_context)
                request_user_email.reset(email_context)
                request_shop_id.reset(shop_context)
        if role_override is not None:
            app.dependency_overrides[get_current_user] = role_override


def test_public_demo_login_isolated_roles_order_workflow_and_reset():
    from app.main import _cleanup_expired_demo_workspaces
    from pathlib import Path
    from app.config import settings
    from app.db import get_conn
    from app.security import DEMO_SESSION_COOKIE_NAME, get_current_user
    from app.tenant_context import request_maintenance, request_shop_id, request_user_email, request_user_id

    role_override = app.dependency_overrides.pop(get_current_user, None)
    demo_clients = []
    demo_shop_ids = []
    created_clip_ids = []
    normal_shop = None
    normal_owner = None
    normal_email = None
    try:
        waiter = TestClient(app)
        demo_clients.append(waiter)
        login = waiter.post("/demo/login")
        assert login.status_code == 200
        assert waiter.cookies.get(DEMO_SESSION_COOKIE_NAME)
        assert "token" not in login.json()
        owner = waiter.get("/auth/me")
        assert owner.status_code == 200
        assert owner.json()["is_demo"] is True
        assert owner.json()["role"] == "owner"
        shop_a = owner.json()["shop_id"]
        owner_id = owner.json()["user_id"]
        demo_shop_ids.append(shop_a)
        assert waiter.get("/auth/me", headers={"X-Demo-Role": "kitchen"}).json()["role"] == "owner"
        assert waiter.get("/team").status_code == 200
        assert waiter.post(
            "/team/invites",
            json={"name": "Blocked Invite", "email": "blocked@example.invalid", "role_key": "waiter"},
        ).status_code == 403

        assert waiter.post("/demo/switch-role", json={"role_key": "manager"}).status_code == 200
        manager = waiter.get("/auth/me").json()
        assert manager["role"] == "manager"
        assert manager["user_id"] != owner_id
        assert waiter.post("/demo/switch-role", json={"role_key": "waiter"}).status_code == 200
        waiter_user = waiter.get("/auth/me").json()
        assert waiter_user["role"] == "waiter"
        assert waiter.get("/team").status_code == 403

        summary = waiter.get("/dashboard/summary")
        assert summary.status_code == 200
        channel_id = summary.json()["channels"][0]["id"]
        transcript_result = waiter.post(
            "/transmissions",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            data={
                "channel_id": channel_id,
                "language": "en",
                "simulated_transcript": "Table 8 ki do biryani",
            },
            files={"audio": ("demo.wav", b"demo-only-audio", "audio/wav")},
        )
        assert transcript_result.status_code == 200, transcript_result.text
        transmission = transcript_result.json()["transmission"]
        created_clip_ids.append(transmission["id"])
        assert transmission["provider_used"] == "demo_text_input"
        assert transmission["is_sample"] is True
        order_action = transcript_result.json()["action"]
        assert order_action["type"] == "create_order"
        order_id = order_action["payload"]["order_id"]

        assert waiter.post("/demo/switch-role", json={"role_key": "kitchen"}).status_code == 200
        kitchen = waiter.get("/auth/me").json()
        assert kitchen["role"] == "kitchen"
        assert kitchen["user_id"] not in {owner_id, waiter_user["user_id"]}
        for status in ("preparing", "ready"):
            updated = waiter.post(
                f"/orders/{order_id}/status",
                headers={"Idempotency-Key": str(uuid.uuid4())},
                json={"status": status},
            )
            assert updated.status_code == 200, updated.text
            assert updated.json()["order"]["status"] == status

        other = TestClient(app)
        demo_clients.append(other)
        assert other.post("/demo/login").status_code == 200
        other_owner = other.get("/auth/me").json()
        shop_b = other_owner["shop_id"]
        demo_shop_ids.append(shop_b)
        assert other_owner["is_demo"] is True
        assert shop_b != shop_a
        other_summary = other.get("/dashboard/summary").json()
        assert all(order["id"] != order_id for order in other_summary["orders"])
        assert other.post(
            f"/orders/{order_id}/status",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"status": "preparing"},
        ).status_code == 404

        assert waiter.post("/demo/switch-role", json={"role_key": "owner"}).status_code == 200
        reset = waiter.post("/demo/reset")
        assert reset.status_code == 200, reset.text
        restored = waiter.get("/auth/me").json()
        assert restored["role"] == "owner"
        restored_summary = waiter.get("/dashboard/summary").json()
        assert len(restored_summary["orders"]) == 6
        assert all(order["id"] != order_id for order in restored_summary["orders"])
        assert waiter.post("/demo/reset").status_code == 429
        assert len(other.get("/dashboard/summary").json()["orders"]) == 6

        normal = TestClient(app)
        normal_email = f"demo-guard-{uuid.uuid4()}@yukti.test"
        registration = normal.post(
            "/auth/register",
            json={
                "name": "Demo Guard Owner",
                "email": normal_email,
                "password": "Normal-passphrase-2026",
                "restaurant_name": "Normal Workspace",
            },
        )
        assert registration.status_code == 200
        normal_shop = registration.json()["restaurant_id"]
        normal_owner = normal.get("/auth/me").json()["user_id"]
        demo_clients.append(normal)
        assert normal.post(
            "/consent",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"consent_version": "v1"},
        ).status_code == 200
        normal_channel = normal.get("/dashboard/summary").json()["channels"][0]["id"]
        blocked_simulation = normal.post(
            "/transmissions",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            data={"channel_id": normal_channel, "simulated_transcript": "Table 8 ki do biryani"},
            files={"audio": ("demo.wav", b"demo-only-audio", "audio/wav")},
        )
        assert blocked_simulation.status_code == 403
        assert waiter.post(
            "/auth/login",
            json={"email": normal_email, "password": "Normal-passphrase-2026"},
        ).status_code == 200
        assert waiter.cookies.get(DEMO_SESSION_COOKIE_NAME) is None
        assert waiter.get("/auth/me").json()["is_demo"] is False
    finally:
        for demo_client in demo_clients:
            demo_client.post("/auth/logout")
        for clip_id in created_clip_ids:
            (Path(settings.audio_storage_dir) / f"{clip_id}.wav").unlink(missing_ok=True)
        if demo_shop_ids:
            maintenance_context = request_maintenance.set(True)
            try:
                with get_conn() as conn:
                    with conn.transaction():
                        with conn.cursor() as cur:
                            cur.execute(
                                """UPDATE demo_sessions
                                   SET revoked_at = COALESCE(revoked_at, NOW())
                                   WHERE shop_id = ANY(%s::uuid[])""",
                                (demo_shop_ids,),
                            )
                            _cleanup_expired_demo_workspaces(cur)
            finally:
                request_maintenance.reset(maintenance_context)
        if normal_shop and normal_owner and normal_email:
            shop_context = request_shop_id.set(normal_shop)
            user_context = request_user_id.set(normal_owner)
            email_context = request_user_email.set(normal_email)
            try:
                with get_conn() as conn:
                    with conn.transaction():
                        with conn.cursor() as cur:
                            cur.execute("DELETE FROM shops WHERE id = %s", (normal_shop,))
            finally:
                request_shop_id.reset(shop_context)
                request_user_id.reset(user_context)
                request_user_email.reset(email_context)
        if role_override is not None:
            app.dependency_overrides[get_current_user] = role_override


def test_waiter_blocked_without_consent_and_cannot_approve():
    from app.security import get_current_user

    unconsented_waiter = {
        "user_id": str(uuid.uuid4()),
        "shop_id": "11111111-1111-1111-1111-111111111111",
        "role_key": "waiter",
        "name": "Test Waiter",
        "email": "test-waiter@yukti.local",
        "preferred_language": "en",
        "consent_version": None,
        "consent_accepted_at": None,
    }
    app.dependency_overrides[get_current_user] = lambda: unconsented_waiter
    try:
        r = client.post(
            "/transmissions",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            data={"channel_id": "33333333-3333-3333-3333-333333333301"},
            files={"audio": ("test.wav", b"RIFF0000WAVEfmt ", "audio/wav")},
        )
        assert r.status_code == 403

        # Waiter cannot approve purchase requests
        r2 = client.post(
            f"/actions/{uuid.uuid4()}/approve",
            headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        assert r2.status_code == 403
    finally:
        app.dependency_overrides.clear()

def test_mark_paid_idempotent_and_reconciles():
    from app.db import get_conn
    from app.security import get_current_user
    from app.tenant_context import request_shop_id, request_user_email, request_user_id

    shop_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    order_id = str(uuid.uuid4())

    t_shop = request_shop_id.set(shop_id)
    t_user = request_user_id.set(user_id)
    t_email = request_user_email.set(f"mgr-{user_id}@yukti.test")
    try:
        with get_conn() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute("INSERT INTO shops (id, name) VALUES (%s, %s)", (shop_id, "Isolated Test Kitchen"))
                    cur.execute(
                        "INSERT INTO shop_roles (shop_id, key, label, permissions) VALUES (%s, 'manager', 'Manager', %s)",
                        (shop_id, ["order:mark_paid"]),
                    )
                    cur.execute(
                        """INSERT INTO profiles (user_id, shop_id, role_key, name, email, consent_version, consent_accepted_at)
                           VALUES (%s, %s, 'manager', 'Test Manager', %s, 'v1', NOW())""",
                        (user_id, shop_id, f"mgr-{user_id}@yukti.test"),
                    )
                    cur.execute(
                        """INSERT INTO orders (id, shop_id, reference_label, status, total_amount, is_sample)
                           VALUES (%s, %s, 'Table 99', 'served', 525.00, FALSE)""",
                        (order_id, shop_id),
                    )

        async def override_manager():
            request_shop_id.set(shop_id)
            request_user_id.set(user_id)
            return {
                "user_id": user_id,
                "shop_id": shop_id,
                "role_key": "manager",
                "name": "Test Manager",
                "email": f"mgr-{user_id}@yukti.test",
                "preferred_language": "en",
                "consent_version": "v1",
                "consent_accepted_at": "2026-01-01T00:00:00Z",
            }

        app.dependency_overrides[get_current_user] = override_manager
        r1 = client.post(
            f"/orders/{order_id}/mark-paid",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"method": "upi"},
        )
        assert r1.status_code == 200
        assert r1.json()["today_sales_total"] == "525.00"
        assert r1.json()["already_paid"] is False
        assert r1.json()["payment_method"] == "upi"

        # Second call with a new key still must not double-count the sale
        r2 = client.post(
            f"/orders/{order_id}/mark-paid",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"method": "cash"},
        )
        assert r2.status_code == 200
        assert r2.json()["today_sales_total"] == "525.00"
        assert r2.json()["already_paid"] is True
        assert r2.json()["payment_method"] == "upi"
    finally:
        app.dependency_overrides.clear()
        request_shop_id.set(shop_id)
        request_user_id.set(user_id)
        try:
            with get_conn() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        cur.execute("DELETE FROM shops WHERE id = %s", (shop_id,))
        finally:
            request_user_id.reset(t_user)
            request_user_email.reset(t_email)
            request_shop_id.reset(t_shop)

def test_telugu_voice_order_extracts_instructions_and_kitchen_notifies():
    from app.ai import rule_based_fallback_extract

    products = [
        {"id": "1", "name": "Chicken Biryani", "aliases": ["biryani"], "unit": "plate"},
        {"id": "2", "name": "Masala Chai", "aliases": ["chai"], "unit": "cup"},
    ]
    extracted = rule_based_fallback_extract("Table 2 ki moodu biryani, less spicy", products)
    assert extracted.action_type == "create_order"
    assert extracted.table_label == "Table 2"
    assert extracted.product_name == "Chicken Biryani"
    assert extracted.quantity == "3"
    assert extracted.special_instructions == "less spicy"

    telugu_script = rule_based_fallback_extract("టేబుల్ 4 రెండు చాయ్, no sugar", products)
    assert telugu_script.action_type == "create_order"
    assert telugu_script.table_label == "Table 4"
    assert telugu_script.product_name == "Masala Chai"
    assert telugu_script.quantity == "2"
    assert telugu_script.special_instructions == "no sugar"

def test_rbac_and_data_isolation_across_roles():
    # Unauthenticated requests must be rejected
    assert client.get("/dashboard/summary").status_code == 401
    assert client.get("/team").status_code == 401

    order_id = "55555555-5555-5555-5555-555555555501"
    product_id = "44444444-4444-4444-4444-444444444401"

    # Waiter & Kitchen cannot access employees, payments, inventory updates, or transmissions
    for role in ("waiter", "kitchen"):
        assert client.get("/team", headers={"X-Demo-Role": role}).status_code == 403
        assert client.post(
            f"/orders/{order_id}/mark-paid",
            headers={"X-Demo-Role": role, "Idempotency-Key": str(uuid.uuid4())},
        ).status_code == 403
        assert client.put(
            f"/inventory/{product_id}",
            headers={"X-Demo-Role": role},
            json={"stock_qty": 10},
        ).status_code == 403
        assert client.get("/transmissions", headers={"X-Demo-Role": role}).status_code == 403

        summary = client.get("/dashboard/summary", headers={"X-Demo-Role": role})
        assert summary.status_code == 200
        data = summary.json()
        assert data["today_sales_total"] == "0.00"
        assert data["transactions"] == []
        assert data["products"] == []
        assert data["employee_activity"] == []
        assert data["recipe_mappings"] == []
        for ord_row in data["orders"]:
            assert "total_amount" not in ord_row
            assert "payment_method" not in ord_row

    # Waiter cannot update order status; Kitchen cannot mark served
    assert client.post(
        f"/orders/{order_id}/status",
        headers={"X-Demo-Role": "waiter", "Idempotency-Key": str(uuid.uuid4())},
        json={"status": "preparing"},
    ).status_code == 403
    assert client.post(
        f"/orders/{order_id}/status",
        headers={"X-Demo-Role": "kitchen", "Idempotency-Key": str(uuid.uuid4())},
        json={"status": "served"},
    ).status_code == 403

def test_audit_log_sanitization_is_metadata_only():
    from app.security import _sanitize_audit_detail

    cleaned = _sanitize_audit_detail({
        "transmission_id": "tx-1",
        "transcript": "secret spoken order",
        "audio_path": "/tmp/clip.wav",
        "translations": [{"text": "translated"}],
        "nested": {"browser_transcript": "should be stripped", "count": 2},
    })
    assert cleaned == {"transmission_id": "tx-1", "nested": {"count": 2}}

def test_complete_end_to_end_restaurant_workflow():
    import io
    import wave
    from app.db import get_conn
    from app.security import get_current_user
    from app.tenant_context import request_shop_id, request_user_email, request_user_id

    owner_email = f"owner-{uuid.uuid4()}@yukti.test"
    owner_client = TestClient(app)
    app.dependency_overrides.pop(get_current_user, None)
    waiter_id = str(uuid.uuid4())
    second_waiter_id = str(uuid.uuid4())
    kitchen_id = str(uuid.uuid4())
    manager_id = str(uuid.uuid4())
    second_owner_id = str(uuid.uuid4())
    shop_id = None

    active_user = None

    async def override_user():
        request_shop_id.set(active_user["shop_id"])
        request_user_id.set(active_user["user_id"])
        request_user_email.set(active_user["email"])
        return active_user

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(b"\x10\x00" * 8000)
    wav_bytes = buf.getvalue()

    try:
        # 1. Owner registers locally, then invites employees.
        r_shop = owner_client.post(
            "/auth/register",
            json={
                "name": "E2E Owner",
                "email": owner_email,
                "password": "E2E-owner-passphrase-2026",
                "restaurant_name": "E2E Spice Kitchen",
            },
        )
        assert r_shop.status_code == 200
        shop_id = r_shop.json()["restaurant_id"]
        assert r_shop.json()["role"] == "owner"
        owner_profile = owner_client.get("/auth/me").json()
        owner_id = owner_profile["user_id"]

        active_user = {
            "user_id": owner_id,
            "shop_id": shop_id,
            "role_key": "owner",
            "name": owner_profile["name"],
            "email": owner_email,
            "preferred_language": "en",
            "consent_version": None,
            "consent_accepted_at": None,
        }
        app.dependency_overrides[get_current_user] = override_user

        invitees = (
            (waiter_id, "waiter", "E2E Waiter"),
            (second_waiter_id, "waiter", "E2E Waiter Two"),
            (kitchen_id, "kitchen", "E2E Kitchen"),
            (manager_id, "manager", "E2E Manager"),
            (second_owner_id, "owner", "E2E Co-owner"),
        )
        invites = {}
        for uid, role_key, label in invitees:
            email = f"{role_key}-{uid}@yukti.test"
            r_inv = client.post(
                "/team/invites",
                json={"name": label, "email": email, "role_key": role_key, "expires_in_hours": 24},
            )
            assert r_inv.status_code == 200
            assert r_inv.json()["delivery_method"] == "code"
            assert r_inv.json()["email"] == email
            invites[uid] = r_inv.json()["join_code"]

        owner_roster = client.get("/team")
        assert owner_roster.status_code == 200
        assert len(owner_roster.json()["employees"]) == 1
        assert len(owner_roster.json()["invitations"]) == len(invitees)
        assert {invite["role_key"] for invite in owner_roster.json()["invitations"]} == {"owner", "manager", "waiter", "kitchen"}

        # 2. Employees join and log in with their assigned roles
        employees = {}
        for uid, role_key, label in invitees:
            email = f"{role_key}-{uid}@yukti.test"
            if uid == waiter_id:
                r_wrong_email = client.post(
                    "/auth/activate",
                    json={"email": f"wrong-{uid}@yukti.test", "invite_code": invites[uid], "password": "E2E-employee-passphrase-2026"},
                )
                assert r_wrong_email.status_code == 403
            r_join = client.post(
                "/auth/activate",
                json={
                    "email": email,
                    "invite_code": invites[uid],
                    "password": "E2E-employee-passphrase-2026",
                    "preferred_language": "te" if role_key == "waiter" else "en",
                },
            )
            assert r_join.status_code == 200
            assert r_join.json()["role"] == role_key
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT * FROM authenticate_profile(%s)", (email,))
                    member_profile = cur.fetchone()

            employee = {
                "user_id": str(member_profile["user_id"]),
                "shop_id": shop_id,
                "role_key": role_key,
                "name": label,
                "email": email,
                "preferred_language": "te" if role_key == "waiter" else "en",
                "consent_version": None,
                "consent_accepted_at": None,
            }
            employee_key = "waiter" if uid == waiter_id else "waiter_two" if uid == second_waiter_id else role_key
            employees[employee_key] = employee
            active_user = employee
            r_me = client.get("/auth/me")
            assert r_me.status_code == 200
            assert r_me.json()["role"] == role_key

        active_user = employees["manager"]
        assert client.get("/team").status_code == 403
        assert client.post(
            "/team/invites",
            json={"name": "Unauthorized", "email": "unauthorized@yukti.test", "role_key": "waiter"},
        ).status_code == 403
        for employee_key in ("waiter", "kitchen"):
            active_user = employees[employee_key]
            assert client.get("/team").status_code == 403
            assert client.post(
                "/team/invites",
                json={"name": "Unauthorized", "email": f"unauthorized-{employee_key}@yukti.test", "role_key": "waiter"},
            ).status_code == 403

        # 3. Waiter accepts consent and creates an order using voice ordering
        active_user = employees["waiter"]
        r_consent = client.post("/consent", headers={"Idempotency-Key": str(uuid.uuid4())}, json={"consent_version": "v1"})
        assert r_consent.status_code == 200
        active_user["consent_version"] = "v1"
        active_user["consent_accepted_at"] = r_consent.json()["consent_accepted_at"]

        r_waiter_dash = client.get("/dashboard/summary")
        assert r_waiter_dash.status_code == 200
        channel_id = r_waiter_dash.json()["channels"][0]["id"]

        r_tx = client.post(
            "/transmissions",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            data={"channel_id": channel_id, "browser_transcript": "Table 4 two biryani, less spicy"},
            files={"audio": ("order.wav", wav_bytes, "audio/wav")},
        )
        assert r_tx.status_code == 200
        action = r_tx.json()["action"]
        assert action["type"] == "create_order"
        order_id = action["payload"]["order_id"]

        # 4. Kitchen receives the order and updates its status (Preparing -> Ready)
        active_user = employees["kitchen"]
        r_kitchen = client.get("/dashboard/summary")
        assert r_kitchen.status_code == 200
        kitchen_orders = r_kitchen.json()["orders"]
        assert len(kitchen_orders) == 1
        assert kitchen_orders[0]["id"] == order_id
        assert kitchen_orders[0]["status"] == "new"
        assert kitchen_orders[0]["special_instructions"] == "less spicy"
        assert kitchen_orders[0]["created_by_name"] == "E2E Waiter"

        r_prep = client.post(
            f"/orders/{order_id}/status",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"status": "preparing"},
        )
        assert r_prep.status_code == 200
        assert r_prep.json()["order"]["status"] == "preparing"

        r_ready = client.post(
            f"/orders/{order_id}/status",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"status": "ready"},
        )
        assert r_ready.status_code == 200
        assert r_ready.json()["order"]["status"] == "ready"

        active_user = {
            "user_id": owner_id,
            "shop_id": shop_id,
            "role_key": "owner",
            "name": "E2E Owner",
            "email": owner_email,
            "preferred_language": "en",
            "consent_version": None,
            "consent_accepted_at": None,
        }
        team_live = client.get("/team")
        assert team_live.status_code == 200
        live_activity = team_live.json()["live_activity"]
        waiter_live = next(activity for activity in live_activity["waiters"] if activity["user_id"] == employees["waiter"]["user_id"])
        assert waiter_live["orders_created"] == 1
        assert waiter_live["active_orders"] == 1
        assert waiter_live["completed_orders"] == 0
        assert live_activity["kitchen"]["incoming_orders"] == 0
        assert live_activity["kitchen"]["preparing_orders"] == 0
        assert live_activity["kitchen"]["ready_orders"] == 1

        # 5. Waiter receives Ready for Pickup state on dashboard
        active_user = employees["waiter"]
        r_waiter_ready = client.get("/dashboard/summary")
        assert r_waiter_ready.status_code == 200
        assert r_waiter_ready.json()["ready_orders_count"] == 1
        assert r_waiter_ready.json()["orders"][0]["status"] == "ready"
        assert "total_amount" not in r_waiter_ready.json()["orders"][0]

        # 6. Manager marks the order as paid using UPI
        active_user = employees["manager"]
        r_paid = client.post(
            f"/orders/{order_id}/mark-paid",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"method": "upi"},
        )
        assert r_paid.status_code == 200
        assert r_paid.json()["already_paid"] is False
        assert r_paid.json()["payment_method"] == "upi"
        assert r_paid.json()["today_sales_total"] == "480.00"

        # 7. Owner dashboard reflects the paid order, transaction history, and revenue
        active_user = {
            "user_id": owner_id,
            "shop_id": shop_id,
            "role_key": "owner",
            "name": "E2E Owner",
            "email": owner_email,
            "preferred_language": "en",
            "consent_version": None,
            "consent_accepted_at": None,
        }
        r_owner = client.get("/dashboard/summary")
        assert r_owner.status_code == 200
        owner_data = r_owner.json()
        assert owner_data["today_sales_total"] == "480.00"
        assert owner_data["today_paid_orders_count"] == 1
        assert owner_data["today_payment_breakdown"]["upi_total"] == "480.00"
        assert owner_data["today_payment_breakdown"]["upi_count"] == 1
        assert owner_data["completed_orders"] == 1
        assert owner_data["orders"][0]["status"] == "paid"
        assert owner_data["orders"][0]["payment_method"] == "upi"
        assert len(owner_data["transactions"]) == 1
        assert owner_data["transactions"][0]["method"] == "upi"
        assert owner_data["transactions"][0]["amount"] == "480.00"
        team_live = client.get("/team")
        assert team_live.status_code == 200
        live_activity = team_live.json()["live_activity"]
        manager_live = next(activity for activity in live_activity["managers"] if activity["user_id"] == employees["manager"]["user_id"])
        waiter_live = next(activity for activity in live_activity["waiters"] if activity["user_id"] == employees["waiter"]["user_id"])
        assert manager_live["sales_today"] == "480.00"
        assert manager_live["payments_today"] == 1
        assert waiter_live["orders_created"] == 1
        assert waiter_live["active_orders"] == 0
        assert waiter_live["completed_orders"] == 1
    finally:
        app.dependency_overrides.clear()
        if shop_id:
            t_shop = request_shop_id.set(shop_id)
            t_user = request_user_id.set(owner_id)
            t_email = request_user_email.set(owner_email)
            try:
                with get_conn() as conn:
                    with conn.transaction():
                        with conn.cursor() as cur:
                            cur.execute(
                                "DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE shop_id = %s)",
                                (shop_id,),
                            )
                            cur.execute("DELETE FROM shops WHERE id = %s", (shop_id,))
            finally:
                request_user_id.reset(t_user)
                request_user_email.reset(t_email)
                request_shop_id.reset(t_shop)


def test_local_whisper_stt_and_waiter_to_kitchen_workflow(monkeypatch, request):
    """Verify keyless local whisper.cpp STT -> order extraction -> kitchen dashboard flow."""
    import io
    import wave
    import httpx
    from pathlib import Path
    from app.db import get_conn
    from app.config import settings
    from app.tenant_context import request_shop_id, request_user_email, request_user_id

    shop_id = "11111111-1111-1111-1111-111111111111"
    waiter_id = _SEEDED_USER_IDS["waiter"]
    kitchen_id = _SEEDED_USER_IDS["kitchen"]
    waiter_email = "waiter@yukti.test"
    consent_context = request_user_id.set(waiter_id)
    consent_shop_context = request_shop_id.set(shop_id)
    consent_email_context = request_user_email.set(waiter_email)
    try:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT consent_version, consent_accepted_at FROM profiles WHERE user_id = %s AND shop_id = %s",
                    (waiter_id, shop_id),
                )
                previous_consent = cur.fetchone()
    finally:
        request_user_id.reset(consent_context)
        request_shop_id.reset(consent_shop_context)
        request_user_email.reset(consent_email_context)

    test_state = {"transmission_id": None, "order_id": None, "consent_at": None, "idempotency": []}

    def cleanup_test_records():
        audio_path = None
        for actor_id, actor_email in ((waiter_id, waiter_email), (kitchen_id, "kitchen@yukti.test")):
            user_context = request_user_id.set(actor_id)
            shop_context = request_shop_id.set(shop_id)
            email_context = request_user_email.set(actor_email)
            try:
                with get_conn() as conn:
                    with conn.transaction():
                        with conn.cursor() as cur:
                            if actor_id == waiter_id:
                                if test_state["transmission_id"]:
                                    cur.execute(
                                        "SELECT audio_path FROM transmissions WHERE id = %s",
                                        (test_state["transmission_id"],),
                                    )
                                    transmission = cur.fetchone()
                                    audio_path = transmission["audio_path"] if transmission else None
                                    cur.execute(
                                        "DELETE FROM actions WHERE transmission_id = %s",
                                        (test_state["transmission_id"],),
                                    )
                                    cur.execute(
                                        "DELETE FROM transmissions WHERE id = %s",
                                        (test_state["transmission_id"],),
                                    )
                                    cur.execute(
                                        "DELETE FROM audit_log WHERE shop_id = %s AND detail->>'transmission_id' = %s",
                                        (shop_id, test_state["transmission_id"]),
                                    )
                                if test_state["order_id"]:
                                    cur.execute(
                                        "DELETE FROM order_items WHERE order_id = %s",
                                        (test_state["order_id"],),
                                    )
                                    cur.execute(
                                        "DELETE FROM orders WHERE id = %s",
                                        (test_state["order_id"],),
                                    )
                                    cur.execute(
                                        "DELETE FROM audit_log WHERE shop_id = %s AND detail->>'order_id' = %s",
                                        (shop_id, test_state["order_id"]),
                                    )
                                if test_state["consent_at"]:
                                    cur.execute(
                                        """DELETE FROM audit_log
                                           WHERE shop_id = %s AND actor_id = %s
                                             AND event = 'consent.accepted'
                                             AND detail->>'version' = 'v1'
                                             AND created_at BETWEEN %s::timestamptz - INTERVAL '1 second'
                                                                AND %s::timestamptz + INTERVAL '1 second'""",
                                        (shop_id, waiter_id, test_state["consent_at"], test_state["consent_at"]),
                                    )
                                cur.execute(
                                    """UPDATE profiles SET consent_version = %s, consent_accepted_at = %s
                                       WHERE user_id = %s AND shop_id = %s""",
                                    (
                                        previous_consent["consent_version"],
                                        previous_consent["consent_accepted_at"],
                                        waiter_id,
                                        shop_id,
                                    ),
                                )
                            keys = [
                                key for key_user_id, key in test_state["idempotency"]
                                if key_user_id == actor_id
                            ]
                            if keys:
                                cur.execute(
                                    "DELETE FROM idempotency_keys WHERE user_id = %s AND key = ANY(%s)",
                                    (actor_id, keys),
                                )
            finally:
                request_user_id.reset(user_context)
                request_shop_id.reset(shop_context)
                request_user_email.reset(email_context)
        if audio_path:
            Path(audio_path).unlink(missing_ok=True)

    request.addfinalizer(cleanup_test_records)

    # Build a minimal valid 16 kHz mono WAV clip
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(b"\x10\x00" * 8000)
    wav_bytes = buf.getvalue()

    monkeypatch.setattr(settings, "local_whisper_url", "http://whisper:8080")
    monkeypatch.setattr(settings, "wispr_api_key", "")
    monkeypatch.setattr(settings, "fallback_stt_api_key", "")
    monkeypatch.setattr(settings, "llm_api_key", "")

    captured_calls = []

    class FakeResp:
        status_code = 200
        text = '{"text":"Table 77 two biryani, less spicy","language":"en"}'

        def json(self):
            return {"text": "Table 77 two biryani, less spicy", "language": "en"}

    async def fake_post(self, url, **kwargs):
        captured_calls.append((url, kwargs))
        return FakeResp()

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    # Ensure demo waiter consent is accepted
    consent_key = str(uuid.uuid4())
    test_state["idempotency"].append((waiter_id, consent_key))
    r_consent = client.post(
        "/consent",
        headers={"X-Demo-Role": "waiter", "Idempotency-Key": consent_key},
        json={"consent_version": "v1"},
    )
    assert r_consent.status_code == 200
    test_state["consent_at"] = r_consent.json()["consent_accepted_at"]

    # 1. Waiter submits recorded audio (no simulated_transcript, no browser_transcript, no API keys)
    transmission_key = str(uuid.uuid4())
    test_state["idempotency"].append((waiter_id, transmission_key))
    r_tx = client.post(
        "/transmissions",
        headers={"X-Demo-Role": "waiter", "Idempotency-Key": transmission_key},
        data={"channel_id": "33333333-3333-3333-3333-333333333301", "language": "te"},
        files={"audio": ("ptt_clip.wav", wav_bytes, "audio/wav")},
    )
    assert r_tx.status_code == 200
    body = r_tx.json()
    assert len(captured_calls) == 1
    assert captured_calls[0][0] == "http://whisper:8080/inference"
    assert captured_calls[0][1]["data"]["language"] == "te"
    uploaded_file = captured_calls[0][1]["files"]["file"]
    assert uploaded_file[0] == "clip.wav"
    assert uploaded_file[2] == "audio/wav"
    with wave.open(io.BytesIO(uploaded_file[1]), "rb") as normalized_wav:
        assert normalized_wav.getframerate() == 16000
        assert normalized_wav.getnchannels() == 1
        assert normalized_wav.getsampwidth() == 2
        assert any(normalized_wav.readframes(normalized_wav.getnframes()))
    assert body["provider_status"] == "ready"
    assert body["transmission"]["provider_used"] == "local_whisper"
    assert body["transmission"]["transcript"] == "Table 77 two biryani, less spicy"
    assert body["action"]["type"] == "create_order"
    assert body["action"]["payload"]["table_label"] == "Table 77"
    assert body["action"]["payload"]["quantity"] == "2"
    assert body["action"]["payload"]["special_instructions"] == "less spicy"
    test_state["transmission_id"] = body["transmission"]["id"]
    order_id = body["action"]["payload"]["order_id"]
    test_state["order_id"] = order_id

    # 2. Kitchen sees the new order on the kitchen dashboard
    r_kitchen = client.get("/dashboard/summary", headers={"X-Demo-Role": "kitchen"})
    assert r_kitchen.status_code == 200
    kitchen_orders = [o for o in r_kitchen.json()["orders"] if o["id"] == order_id]
    assert len(kitchen_orders) == 1
    assert kitchen_orders[0]["reference_label"] == "Table 77"
    assert kitchen_orders[0]["status"] == "new"

    # 3. Kitchen marks order Preparing -> Ready
    prep_key = str(uuid.uuid4())
    test_state["idempotency"].append((kitchen_id, prep_key))
    r_prep = client.post(
        f"/orders/{order_id}/status",
        headers={"X-Demo-Role": "kitchen", "Idempotency-Key": prep_key},
        json={"status": "preparing"},
    )
    assert r_prep.status_code == 200
    assert r_prep.json()["order"]["status"] == "preparing"

    ready_key = str(uuid.uuid4())
    test_state["idempotency"].append((kitchen_id, ready_key))
    r_ready = client.post(
        f"/orders/{order_id}/status",
        headers={"X-Demo-Role": "kitchen", "Idempotency-Key": ready_key},
        json={"status": "ready"},
    )
    assert r_ready.status_code == 200
    assert r_ready.json()["order"]["status"] == "ready"


def test_demo_login_cookie_attributes_for_proxy_https_and_http():
    from app.db import get_conn
    from app.main import _cleanup_expired_demo_workspaces
    from app.security import DEMO_SESSION_COOKIE_NAME, get_current_user
    from app.tenant_context import request_maintenance

    role_override = app.dependency_overrides.pop(get_current_user, None)
    demo_shop_ids: list[str] = []
    client_ip = f"10.0.0.{uuid.uuid4().int % 200 + 20}"
    try:
        http_client = TestClient(app)
        http_login = http_client.post("/demo/login", headers={"X-Forwarded-For": client_ip})
        assert http_login.status_code == 200, http_login.text
        http_cookie = http_login.headers.get("set-cookie", "")
        assert "yukti_demo_session=" in http_cookie
        assert "HttpOnly" in http_cookie
        assert "SameSite=lax" in http_cookie
        assert "Secure" not in http_cookie
        me_http = http_client.get("/auth/me")
        assert me_http.status_code == 200, me_http.text
        demo_shop_ids.append(me_http.json()["shop_id"])

        https_client = TestClient(app)
        https_login = https_client.post(
            "/demo/login",
            headers={"X-Forwarded-Proto": "https", "X-Forwarded-For": client_ip},
        )
        assert https_login.status_code == 200, https_login.text
        https_cookie = https_login.headers.get("set-cookie", "")
        assert "yukti_demo_session=" in https_cookie
        assert "HttpOnly" in https_cookie
        assert "SameSite=none" in https_cookie
        assert "Secure" in https_cookie

        cookie_val = https_login.cookies.get(DEMO_SESSION_COOKIE_NAME)
        assert cookie_val
        me_https = https_client.get("/auth/me", cookies={DEMO_SESSION_COOKIE_NAME: cookie_val})
        assert me_https.status_code == 200, me_https.text
        assert me_https.json()["is_demo"] is True
        demo_shop_ids.append(me_https.json()["shop_id"])

        https_logout = https_client.post(
            "/auth/logout",
            headers={"X-Forwarded-Proto": "https"},
            cookies={DEMO_SESSION_COOKIE_NAME: cookie_val},
        )
        assert https_logout.status_code == 200
        clear_cookie = https_logout.headers.get("set-cookie", "")
        assert "yukti_demo_session=" in clear_cookie
        assert "SameSite=none" in clear_cookie
        assert "Secure" in clear_cookie
    finally:
        if role_override is not None:
            app.dependency_overrides[get_current_user] = role_override
        if demo_shop_ids:
            maintenance_context = request_maintenance.set(True)
            try:
                with get_conn() as conn:
                    with conn.transaction():
                        with conn.cursor() as cur:
                            cur.execute(
                                """UPDATE demo_sessions
                                   SET revoked_at = COALESCE(revoked_at, NOW())
                                   WHERE shop_id = ANY(%s::uuid[])""",
                                (demo_shop_ids,),
                            )
                            _cleanup_expired_demo_workspaces(cur)
            finally:
                request_maintenance.reset(maintenance_context)

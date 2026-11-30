import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import json
import logging
from pathlib import Path
import secrets
from typing import Optional
import uuid
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from livekit import api
from psycopg.errors import UniqueViolation

from app.ai import build_voice_diagnostics, extract_action_from_transcript, translate_caption
from app.config import settings
from app.db import get_conn
from app.schemas import AuthActivateRequest, AuthLoginRequest, AuthRegisterRequest, ConsentRequest, DemoRoleSwitchRequest, InviteCreateRequest, LiveKitTokenRequest, OrderStatusRequest, PaymentRequest, RecipeUpdateRequest, StockUpdateRequest
from app.security import DEMO_SESSION_COOKIE_NAME, DEMO_SESSION_TTL, SESSION_COOKIE_NAME, create_session, get_current_user, hash_password, hash_request, require_consent, require_permission, set_demo_session_cookie, set_invite_context, set_session_cookie, verify_password_or_dummy, write_audit
from app.services import apply_extracted_action, round_money, shop_today_date
from app.speech import check_wav_duration_seconds, normalize_to_wav_16k, transcribe_audio
from app.tenant_context import request_invite_hash, request_maintenance, request_session_hash, request_shop_id, request_user_email, request_user_id

logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
logger = logging.getLogger(__name__)

app = FastAPI(title="Yukti Backend", version="0.2.0")
trusted_origins = [origin.strip() for origin in settings.frontend_origins.split(",") if origin.strip() and origin.strip() != "*"]
app.add_middleware(CORSMiddleware, allow_origins=trusted_origins, allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Authorization", "Content-Type", "Idempotency-Key"], allow_credentials=True)

DEMO_LOGIN_LIMIT_PER_MINUTE = 5
DEMO_MAX_ACTIVE_PER_IP = 20
DEMO_MAX_ACTIVE_TOTAL = 100
DEMO_MAX_TRANSMISSIONS = 12
DEMO_MAX_AUDIO_BYTES = 1024 * 1024


def _cleanup_expired_demo_workspaces(cur) -> None:
    cur.execute(
        """SELECT DISTINCT shop_id
           FROM demo_sessions
           WHERE revoked_at IS NOT NULL OR expires_at <= NOW()"""
    )
    expired_shop_ids = [str(row["shop_id"]) for row in cur.fetchall()]
    for shop_id in expired_shop_ids:
        cur.execute("SELECT set_config('app.shop_id', %s, true)", (shop_id,))
        cur.execute("SELECT audio_path FROM transmissions WHERE shop_id = %s AND audio_path IS NOT NULL", (shop_id,))
        for row in cur.fetchall():
            Path(row["audio_path"]).unlink(missing_ok=True)

        cur.execute("SELECT user_id FROM profiles WHERE shop_id = %s", (shop_id,))
        profile_ids = [str(row["user_id"]) for row in cur.fetchall()]
        for profile_id in profile_ids:
            cur.execute("SELECT set_config('app.user_id', %s, true)", (profile_id,))
            cur.execute("DELETE FROM auth_sessions WHERE shop_id = %s AND user_id = %s", (shop_id, profile_id))
            cur.execute("DELETE FROM idempotency_keys WHERE shop_id = %s AND user_id = %s", (shop_id, profile_id))

        cur.execute("DELETE FROM restaurant_invites WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM payments WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM financial_entries WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM audit_log WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM purchase_requests WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM actions WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM transmissions WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM orders WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM product_ingredients WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM products WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM demo_sessions WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM profiles WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM shop_roles WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM channels WHERE shop_id = %s", (shop_id,))
        cur.execute("DELETE FROM shops WHERE id = %s", (shop_id,))


def _record_demo_login_attempt(ip_hash: str) -> None:
    maintenance_token = request_maintenance.set(True)
    try:
        with get_conn() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (ip_hash,))
                    cur.execute("DELETE FROM demo_login_attempts WHERE attempted_at < NOW() - INTERVAL '1 day'")
                    _cleanup_expired_demo_workspaces(cur)
                    cur.execute(
                        "SELECT COUNT(*) AS count FROM demo_login_attempts WHERE ip_hash = %s AND attempted_at > NOW() - INTERVAL '1 minute'",
                        (ip_hash,),
                    )
                    if cur.fetchone()["count"] >= DEMO_LOGIN_LIMIT_PER_MINUTE:
                        raise HTTPException(status_code=429, detail="Demo login limit reached. Try again shortly.")
                    cur.execute(
                        "SELECT COUNT(*) AS count FROM demo_sessions WHERE revoked_at IS NULL AND expires_at > NOW() AND ip_hash = %s",
                        (ip_hash,),
                    )
                    if cur.fetchone()["count"] >= DEMO_MAX_ACTIVE_PER_IP:
                        raise HTTPException(status_code=429, detail="Too many active demo workspaces from this network.")
                    cur.execute(
                        "SELECT COUNT(*) AS count FROM demo_sessions WHERE revoked_at IS NULL AND expires_at > NOW()"
                    )
                    if cur.fetchone()["count"] >= DEMO_MAX_ACTIVE_TOTAL:
                        raise HTTPException(status_code=503, detail="Public demo capacity is temporarily full.")
                    cur.execute("INSERT INTO demo_login_attempts (ip_hash) VALUES (%s)", (ip_hash,))
    finally:
        request_maintenance.reset(maintenance_token)


def _seed_demo_business_data(
    cur,
    shop_id: str,
    manager_id: str,
    waiter_id: str,
    channel_id: str,
) -> None:
    products = [
        ("Chicken Biryani", ["biryani", "dum biryani"], "35.000", "plate", "10.000", "240.00", "110.00"),
        ("Paneer", ["cottage cheese"], "12.000", "kg", "5.000", "210.00", "95.00"),
        ("Butter Naan", ["naan", "roti"], "60.000", "piece", "15.000", "45.00", "15.00"),
        ("Masala Chai", ["chai", "tea"], "80.000", "cup", "20.000", "25.00", "8.00"),
        ("Basmati Rice", ["rice"], "18.000", "kg", "10.000", "120.00", "75.00"),
    ]
    cur.executemany(
        """INSERT INTO products
           (shop_id, name, aliases, stock_qty, unit, low_threshold, unit_price, unit_cost, is_sample)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, TRUE)""",
        [(shop_id, *product) for product in products],
    )
    cur.execute("SELECT id, name, unit, unit_price FROM products WHERE shop_id = %s", (shop_id,))
    products_by_name = {row["name"]: row for row in cur.fetchall()}

    now = datetime.now(timezone.utc)
    order_specs = [
        ("Table 7", "new", [("Chicken Biryani", Decimal("2"))], now - timedelta(minutes=3), "Less spicy"),
        ("Table 4", "preparing", [("Masala Chai", Decimal("2"))], now - timedelta(minutes=8), None),
        ("Table 2", "ready", [("Butter Naan", Decimal("2"))], now - timedelta(minutes=12), None),
        ("Table 5", "served", [("Paneer", Decimal("1"))], now - timedelta(minutes=35), None),
        ("Table 1", "paid", [("Chicken Biryani", Decimal("2"))], now - timedelta(minutes=20), None),
        ("Table 3", "paid", [("Masala Chai", Decimal("2"))], now - timedelta(days=2), None),
    ]
    created_orders: dict[str, str] = {}
    for label, status, items, created_at, notes in order_specs:
        total = sum(
            (qty * Decimal(str(products_by_name[name]["unit_price"])) for name, qty in items),
            Decimal("0"),
        )
        cur.execute(
            """INSERT INTO orders
               (shop_id, reference_label, status, total_amount, special_instructions, created_by, is_sample, created_at)
               VALUES (%s, %s, %s, %s, %s, %s, TRUE, %s) RETURNING id""",
            (shop_id, label, status, total, notes, waiter_id, created_at),
        )
        order_id = str(cur.fetchone()["id"])
        created_orders[label] = order_id
        for product_name, qty in items:
            product = products_by_name[product_name]
            cur.execute(
                "INSERT INTO order_items (order_id, product_id, qty, unit_price) VALUES (%s, %s, %s, %s)",
                (order_id, product["id"], qty, product["unit_price"]),
            )

    for label, method, paid_at in (
        ("Table 1", "upi", now - timedelta(minutes=10)),
        ("Table 3", "cash", now - timedelta(days=2)),
    ):
        order_id = created_orders[label]
        amount = next(spec for spec in order_specs if spec[0] == label)[2]
        total = sum(
            (qty * Decimal(str(products_by_name[name]["unit_price"])) for name, qty in amount),
            Decimal("0"),
        )
        cur.execute(
            "INSERT INTO payments (shop_id, order_id, amount, method, paid_at, created_by) VALUES (%s, %s, %s, %s, %s, %s)",
            (shop_id, order_id, total, method, paid_at, manager_id),
        )
        cur.execute(
            """INSERT INTO financial_entries
               (shop_id, kind, category, amount, entry_date, note, source_type, source_id, created_by, is_sample)
               VALUES (%s, 'sale', 'restaurant_sale', %s, %s, %s, 'order', %s, %s, TRUE)""",
            (shop_id, total, paid_at.astimezone(ZoneInfo(settings.shop_timezone)).date(), label, order_id, manager_id),
        )

    transcripts = [
        ("Table four ki do biryani", "mixed"),
        ("టేబుల్ 2కి రెండు చాయ్", "te"),
        ("टेबल 5 के लिए एक नान", "hi"),
    ]
    transmission_ids = []
    for transcript, detected_language in transcripts:
        cur.execute(
            """INSERT INTO transmissions
               (shop_id, channel_id, sender_id, audio_expired_at, duration, transcript,
                detected_language, provider_used, is_sample)
               VALUES (%s, %s, %s, NOW() + INTERVAL '24 hours', 2.4, %s, %s, 'demo_seed', TRUE)
               RETURNING id""",
            (shop_id, channel_id, waiter_id, transcript, detected_language),
        )
        transmission_ids.append(str(cur.fetchone()["id"]))
    translated_samples = [
        (transmission_ids[0], "en", "Two Chicken Biryanis for Table 4"),
        (transmission_ids[0], "hi", "टेबल 4 के लिए दो चिकन बिरयानी"),
        (transmission_ids[0], "te", "టేబుల్ 4 కోసం రెండు చికెన్ బిర్యానీలు"),
        (transmission_ids[1], "en", "Two teas for Table 2"),
        (transmission_ids[1], "hi", "टेबल 2 के लिए दो चाय"),
        (transmission_ids[1], "te", "టేబుల్ 2 కోసం రెండు చాయ్‌లు"),
        (transmission_ids[2], "en", "One naan for Table 5"),
        (transmission_ids[2], "hi", "टेबल 5 के लिए एक नान"),
        (transmission_ids[2], "te", "టేబుల్ 5 కోసం ఒక నాన్"),
    ]
    cur.executemany(
        """INSERT INTO transmission_translations (transmission_id, target_language, text, model)
           VALUES (%s, %s, %s, 'demo_seed')""",
        translated_samples,
    )

    for product_name, quantity, needed_by, status in (
        ("Paneer", Decimal("5"), "tomorrow", "pending"),
        ("Basmati Rice", Decimal("10"), "this week", "approved"),
    ):
        product = products_by_name[product_name]
        action_status = "pending" if status == "pending" else "approved"
        cur.execute(
            """INSERT INTO actions
               (shop_id, transmission_id, type, payload, tier, status, applied_by)
               VALUES (%s, %s, 'create_purchase_request', %s::jsonb, 'Red', %s, %s)
               RETURNING id""",
            (
                shop_id,
                transmission_ids[0],
                json.dumps({"product_name": product_name, "quantity": str(quantity), "unit": product["unit"], "needed_by": needed_by}),
                action_status,
                manager_id,
            ),
        )
        action_id = cur.fetchone()["id"]
        cur.execute(
            """INSERT INTO purchase_requests (shop_id, action_id, product_id, qty, needed_by, status)
               VALUES (%s, %s, %s, %s, %s, %s)""",
            (shop_id, action_id, product["id"], quantity, needed_by, status),
        )


def _create_demo_workspace(ip_hash: str, request: Request, response: Response) -> dict:
    shop_id = str(uuid.uuid4())
    owner_id, manager_id, waiter_id, kitchen_id = (str(uuid.uuid4()) for _ in range(4))
    session_id = str(uuid.uuid4())
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    request_user_id.set(owner_id)
    request_user_email.set(f"demo-{owner_id}@example.invalid")
    request_shop_id.set(shop_id)
    request_session_hash.set(token_hash)

    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """INSERT INTO shops (id, name, timezone, config)
                       VALUES (%s, %s, %s, %s::jsonb)""",
                    (
                        shop_id,
                        "Yukti Public Demo Restaurant",
                        settings.shop_timezone,
                        json.dumps({"public_demo": True, "demo_session": session_id}),
                    ),
                )
                roles = [
                    (shop_id, "owner", "Owner", ["*"]),
                    (shop_id, "manager", "Manager", ["order:create", "order:update", "order:mark_paid", "stock:manage", "purchase:create", "purchase:approve", "transmission:view"]),
                    (shop_id, "waiter", "Waiter", ["order:create"]),
                    (shop_id, "kitchen", "Kitchen", ["order:update", "stock:alert"]),
                ]
                cur.executemany(
                    "INSERT INTO shop_roles (shop_id, key, label, permissions) VALUES (%s, %s, %s, %s)",
                    roles,
                )
                profiles = [
                    (owner_id, "owner", "Demo Owner"),
                    (manager_id, "manager", "Demo Manager"),
                    (waiter_id, "waiter", "Demo Waiter"),
                    (kitchen_id, "kitchen", "Demo Kitchen"),
                ]
                for user_id, role_key, name in profiles:
                    email = f"demo-{user_id}@example.invalid"
                    cur.execute("SELECT set_config('app.user_id', %s, true)", (user_id,))
                    cur.execute(
                        """INSERT INTO profiles
                           (user_id, shop_id, role_key, name, email, consent_version, consent_accepted_at)
                           VALUES (%s, %s, %s, %s, %s, 'v1', NOW())""",
                        (user_id, shop_id, role_key, name, email),
                    )
                cur.execute("SELECT set_config('app.user_id', %s, true)", (owner_id,))
                cur.execute(
                    "INSERT INTO channels (shop_id, name) VALUES (%s, 'Demo Service ↔ Kitchen') RETURNING id",
                    (shop_id,),
                )
                channel_id = str(cur.fetchone()["id"])
                cur.executemany(
                    "INSERT INTO channel_members (channel_id, user_id) VALUES (%s, %s)",
                    [(channel_id, user_id) for user_id, _, _ in profiles],
                )
                _seed_demo_business_data(
                    cur, shop_id, manager_id, waiter_id, channel_id
                )
                cur.execute(
                    """INSERT INTO demo_sessions
                       (id, token_hash, shop_id, owner_user_id, active_user_id, ip_hash, expires_at)
                       VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                    (
                        session_id,
                        token_hash,
                        shop_id,
                        owner_id,
                        owner_id,
                        ip_hash,
                        datetime.now(timezone.utc) + DEMO_SESSION_TTL,
                    ),
                )
    set_demo_session_cookie(response, request, token)
    return {"ok": True, "restaurant_name": "Yukti Public Demo Restaurant"}


async def audio_retention_worker():
    while True:
        request_maintenance.set(True)
        try:
            with get_conn() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        _cleanup_expired_demo_workspaces(cur)
                        cur.execute("SELECT id, audio_path, shop_id FROM transmissions WHERE audio_path IS NOT NULL AND audio_expired_at <= NOW() FOR UPDATE")
                        expired_by_shop = {}
                        for item in cur.fetchall():
                            Path(item["audio_path"]).unlink(missing_ok=True)
                            cur.execute("UPDATE transmissions SET audio_path = NULL WHERE id = %s", (item["id"],))
                            key = str(item["shop_id"])
                            expired_by_shop[key] = expired_by_shop.get(key, 0) + 1
                        for shop_id, count in expired_by_shop.items():
                            write_audit(cur, shop_id, None, "audio.retention_sweep", {"expired_count": count})
        except Exception:
            logging.getLogger(__name__).exception("Audio retention sweep failed")
        finally:
            request_maintenance.set(False)
        await asyncio.sleep(900)

def ensure_orders_metadata_columns():
    try:
        with get_conn() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        """SELECT column_name FROM information_schema.columns
                           WHERE table_schema = 'public' AND table_name = 'orders'
                             AND column_name IN ('special_instructions', 'created_by')"""
                    )
                    existing = {row["column_name"] for row in cur.fetchall()}
                    if "special_instructions" not in existing or "created_by" not in existing:
                        cur.execute("ALTER TABLE orders ADD COLUMN IF NOT EXISTS special_instructions TEXT")
                        cur.execute("ALTER TABLE orders ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES profiles(user_id)")
    except Exception as exc:
        logging.getLogger(__name__).warning("Could not auto-apply orders metadata migration on startup: %s", exc)

@app.on_event("startup")
async def start_audio_retention_worker():
    ensure_orders_metadata_columns()
    app.state.audio_retention_task = asyncio.create_task(audio_retention_worker())

@app.on_event("shutdown")
async def stop_audio_retention_worker():
    task = getattr(app.state, "audio_retention_task", None)
    if task:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

@app.middleware("http")
async def reset_tenant_context(request, call_next):
    tokens = (
        (request_user_id, request_user_id.set(None)),
        (request_user_email, request_user_email.set(None)),
        (request_shop_id, request_shop_id.set(None)),
        (request_invite_hash, request_invite_hash.set(None)),
        (request_session_hash, request_session_hash.set(None)),
        (request_maintenance, request_maintenance.set(False)),
    )
    try:
        return await call_next(request)
    finally:
        for variable, token in reversed(tokens):
            variable.reset(token)

def check_idempotency(cur, user: dict, endpoint: str, key: str | None, req_hash: str):
    if not key:
        raise HTTPException(status_code=400, detail="Idempotency-Key header is required")
    cur.execute(
        "SELECT * FROM idempotency_keys WHERE user_id = %s AND endpoint = %s AND key = %s",
        (user["user_id"], endpoint, key),
    )
    existing = cur.fetchone()
    if existing:
        if existing["request_hash"] != req_hash:
            raise HTTPException(status_code=422, detail="Idempotency-Key reused with different payload")
        return JSONResponse(status_code=existing["status_code"], content=existing["response"])
    return None

def save_idempotency(cur, user: dict, endpoint: str, key: str, req_hash: str, status_code: int, response: dict):
    cur.execute(
        """INSERT INTO idempotency_keys (key, shop_id, user_id, endpoint, request_hash, status_code, response)
           VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb)""",
        (key, user["shop_id"], user["user_id"], endpoint, req_hash, status_code, json.dumps(response, default=str)),
    )

def fetch_recent_transmissions(cur, shop_id: str, limit: int = 25) -> list[dict]:
    cur.execute(
        """SELECT t.*, p.name AS sender_name, p.role_key AS sender_role
           FROM transmissions t
           JOIN profiles p ON p.user_id = t.sender_id
           WHERE t.shop_id = %s
           ORDER BY t.created_at DESC
           LIMIT %s""",
        (shop_id, limit),
    )
    txs = cur.fetchall()
    for tx in txs:
        cur.execute(
            "SELECT target_language, text, model, status FROM transmission_translations WHERE transmission_id = %s",
            (tx["id"],),
        )
        tx["translations"] = cur.fetchall()
        cur.execute(
            "SELECT id, type, tier, status, payload, undo_until FROM actions WHERE transmission_id = %s LIMIT 1",
            (tx["id"],),
        )
        tx["action"] = cur.fetchone()
        tx["audio_available"] = bool(tx.get("audio_path")) and tx["audio_expired_at"] > datetime.now(timezone.utc)
        tx.pop("audio_path", None)
    return txs

@app.get("/health")
def health():
    db_ok = False
    try:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                db_ok = True
    except Exception:
        db_ok = False

    return {
        "ok": db_ok,
        "database": "connected" if db_ok else "error",
        "providers": {
            "local_whisper": "configured" if settings.local_whisper_url.strip() else "key_not_set",
            "wispr_flow": "configured" if settings.wispr_api_key else "key_not_set",
            "fallback_stt": "configured" if settings.fallback_stt_api_key else "key_not_set",
            "llm": "configured" if settings.llm_api_key else "key_not_set",
            "livekit": "configured" if (settings.livekit_url and settings.livekit_api_key and settings.livekit_api_secret) else "key_not_set",
        },
    }

@app.get("/auth/me")
def auth_me(user: dict = Depends(get_current_user)):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT name FROM shops WHERE id = %s", (user["shop_id"],))
            shop = cur.fetchone()
    return {"user_id": str(user["user_id"]), "shop_id": str(user["shop_id"]), "restaurant_name": shop["name"] if shop else "", "name": user["name"], "email": user["email"], "role": user["role_key"], "preferred_language": user["preferred_language"], "is_demo": bool(user.get("is_demo"))}


@app.post("/demo/login")
def public_demo_login(request: Request, response: Response):
    existing_token = request.cookies.get(DEMO_SESSION_COOKIE_NAME, "")
    if len(existing_token) == 43 and existing_token.isascii():
        existing_hash = hashlib.sha256(existing_token.encode("ascii")).hexdigest()
        request_session_hash.set(existing_hash)
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """SELECT 1 FROM demo_sessions
                       WHERE token_hash = %s AND revoked_at IS NULL AND expires_at > NOW()""",
                    (existing_hash,),
                )
                if cur.fetchone():
                    return {"ok": True}
    client_host = request.client.host if request.client else "unknown"
    ip_hash = hashlib.sha256(client_host.encode("utf-8")).hexdigest()
    _record_demo_login_attempt(ip_hash)
    return _create_demo_workspace(ip_hash, request, response)


@app.post("/demo/switch-role")
def switch_demo_role(body: DemoRoleSwitchRequest, user: dict = Depends(get_current_user)):
    if not user.get("is_demo"):
        raise HTTPException(status_code=403, detail="Role switching is only available in a public demo workspace")
    token_hash = request_session_hash.get()
    if not token_hash:
        raise HTTPException(status_code=401, detail="Demo session is missing")
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """SELECT user_id FROM profiles
                       WHERE shop_id = %s AND role_key = %s
                       LIMIT 1""",
                    (user["shop_id"], body.role_key),
                )
                target = cur.fetchone()
                if not target:
                    raise HTTPException(status_code=404, detail="Demo role is unavailable")
                cur.execute(
                    """UPDATE demo_sessions
                       SET active_user_id = %s
                       WHERE token_hash = %s AND shop_id = %s
                         AND revoked_at IS NULL AND expires_at > NOW()""",
                    (target["user_id"], token_hash, user["shop_id"]),
                )
                if cur.rowcount != 1:
                    raise HTTPException(status_code=401, detail="Your demo session has expired. Start a new demo.")
    return {"ok": True, "role": body.role_key}


def _restore_demo_workspace(user: dict) -> None:
    token_hash = request_session_hash.get()
    if not token_hash:
        raise HTTPException(status_code=401, detail="Demo session is missing")
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """SELECT last_reset_at FROM demo_sessions
                       WHERE token_hash = %s AND shop_id = %s
                         AND revoked_at IS NULL AND expires_at > NOW()
                       FOR UPDATE""",
                    (token_hash, user["shop_id"]),
                )
                session = cur.fetchone()
                if not session:
                    raise HTTPException(status_code=401, detail="Your demo session has expired. Start a new demo.")
                if session["last_reset_at"] and session["last_reset_at"] > datetime.now(timezone.utc) - timedelta(minutes=1):
                    raise HTTPException(status_code=429, detail="The demo workspace can only be reset once per minute.")
                cur.execute("SELECT user_id, role_key FROM profiles WHERE shop_id = %s", (user["shop_id"],))
                profiles = {row["role_key"]: str(row["user_id"]) for row in cur.fetchall()}
                if set(profiles) != {"owner", "manager", "waiter", "kitchen"}:
                    raise HTTPException(status_code=409, detail="Demo identities are incomplete and cannot be reset")
                cur.execute("SELECT id FROM channels WHERE shop_id = %s ORDER BY created_at LIMIT 1", (user["shop_id"],))
                channel = cur.fetchone()
                if not channel:
                    raise HTTPException(status_code=409, detail="Demo service channel is unavailable")

                cur.execute("SELECT audio_path FROM transmissions WHERE shop_id = %s AND audio_path IS NOT NULL", (user["shop_id"],))
                for row in cur.fetchall():
                    Path(row["audio_path"]).unlink(missing_ok=True)
                cur.execute("DELETE FROM audit_log WHERE shop_id = %s", (user["shop_id"],))
                for profile_id in profiles.values():
                    cur.execute("SELECT set_config('app.user_id', %s, true)", (profile_id,))
                    cur.execute(
                        "DELETE FROM idempotency_keys WHERE shop_id = %s AND user_id = %s",
                        (user["shop_id"], profile_id),
                    )
                cur.execute("DELETE FROM actions WHERE shop_id = %s", (user["shop_id"],))
                cur.execute("DELETE FROM purchase_requests WHERE shop_id = %s", (user["shop_id"],))
                cur.execute("DELETE FROM payments WHERE shop_id = %s", (user["shop_id"],))
                cur.execute("DELETE FROM financial_entries WHERE shop_id = %s", (user["shop_id"],))
                cur.execute("DELETE FROM transmissions WHERE shop_id = %s", (user["shop_id"],))
                cur.execute("DELETE FROM orders WHERE shop_id = %s", (user["shop_id"],))
                cur.execute("DELETE FROM product_ingredients WHERE shop_id = %s", (user["shop_id"],))
                cur.execute("DELETE FROM products WHERE shop_id = %s", (user["shop_id"],))

                owner_id = profiles["owner"]
                request_user_id.set(owner_id)
                cur.execute("SELECT set_config('app.user_id', %s, true)", (owner_id,))
                _seed_demo_business_data(
                    cur,
                    user["shop_id"],
                    profiles["manager"],
                    profiles["waiter"],
                    str(channel["id"]),
                )
                cur.execute(
                    """UPDATE demo_sessions SET active_user_id = %s, last_reset_at = NOW()
                       WHERE token_hash = %s AND shop_id = %s""",
                    (owner_id, token_hash, user["shop_id"]),
                )


@app.post("/demo/reset")
def reset_demo_workspace(user: dict = Depends(get_current_user)):
    if not user.get("is_demo") or user["role_key"] != "owner":
        raise HTTPException(status_code=403, detail="Only the demo owner can restore demo data")
    _restore_demo_workspace(user)
    return {"ok": True}

@app.post("/auth/register")
def register_owner(body: AuthRegisterRequest, request: Request, response: Response):
    user_id = str(uuid.uuid4())
    shop_id = str(uuid.uuid4())
    email = body.email
    password_hash = hash_password(body.password)
    request_user_id.set(user_id)
    request_user_email.set(email)
    request_shop_id.set(shop_id)
    try:
        with get_conn() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute("SELECT email_has_yukti_profile(%s) AS registered", (email,))
                    if cur.fetchone()["registered"]:
                        raise HTTPException(status_code=409, detail="An account with this email already exists")

                    cur.execute(
                        "INSERT INTO shops (id, name, timezone) VALUES (%s, %s, %s) RETURNING id",
                        (shop_id, body.restaurant_name, settings.shop_timezone),
                    )
                    shop_id = str(cur.fetchone()["id"])
                    roles = [
                        (shop_id, "owner", "Owner", ["*"]),
                        (shop_id, "manager", "Manager", ["order:create", "order:update", "order:mark_paid", "stock:manage", "purchase:create", "purchase:approve", "transmission:view"]),
                        (shop_id, "waiter", "Waiter", ["order:create"]),
                        (shop_id, "kitchen", "Kitchen", ["order:update", "stock:alert"]),
                    ]
                    cur.executemany(
                        "INSERT INTO shop_roles (shop_id, key, label, permissions) VALUES (%s, %s, %s, %s)",
                        roles,
                    )
                    cur.execute(
                        """INSERT INTO profiles (user_id, shop_id, role_key, name, email, password_hash)
                           VALUES (%s, %s, 'owner', %s, %s, %s)""",
                        (user_id, shop_id, body.name, email, password_hash),
                    )
                    cur.execute(
                        "INSERT INTO channels (shop_id, name) VALUES (%s, 'Counter ↔ Kitchen') RETURNING id",
                        (shop_id,),
                    )
                    cur.execute(
                        "INSERT INTO channel_members (channel_id, user_id) VALUES (%s, %s)",
                        (cur.fetchone()["id"], user_id),
                    )
                    starter_products = [
                        (shop_id, "Chicken Biryani", ["biryani", "dum biryani"], 35.000, "plate", 10.000, 240.00, 110.00, False),
                        (shop_id, "Paneer", ["cottage cheese", "paneer tikka"], 12.000, "kg", 5.000, 210.00, 95.00, False),
                        (shop_id, "Butter Naan", ["naan", "roti"], 60.000, "unit", 15.000, 45.00, 15.00, False),
                        (shop_id, "Masala Chai", ["chai", "tea"], 80.000, "cup", 20.000, 25.00, 8.00, False),
                        (shop_id, "Basmati Rice", ["rice"], 18.000, "kg", 10.000, 120.00, 75.00, False),
                    ]
                    cur.executemany(
                        """INSERT INTO products (shop_id, name, aliases, stock_qty, unit, low_threshold, unit_price, unit_cost, is_sample)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                        starter_products,
                    )
                    token, _ = create_session(cur, user_id, shop_id)
                    write_audit(cur, shop_id, user_id, "restaurant.created", {"restaurant_id": shop_id})
    except UniqueViolation as exc:
        raise HTTPException(status_code=409, detail="An account with this email already exists") from exc

    set_session_cookie(response, request, token)
    return {"ok": True, "restaurant_id": shop_id, "restaurant_name": body.restaurant_name, "role": "owner"}


@app.post("/auth/login")
def login(body: AuthLoginRequest, request: Request, response: Response):
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM authenticate_profile(%s)", (body.email,))
                user = cur.fetchone()
                password_valid = verify_password_or_dummy(body.password, user["password_hash"] if user else None)
                if not user or not password_valid:
                    raise HTTPException(status_code=401, detail="Invalid email or password")

                user_id = str(user["user_id"])
                shop_id = str(user["shop_id"])
                request_user_id.set(user_id)
                request_shop_id.set(shop_id)
                cur.execute(
                    "SELECT set_config('app.user_id', %s, true), set_config('app.shop_id', %s, true)",
                    (user_id, shop_id),
                )
                token, _ = create_session(cur, user_id, shop_id)

    set_session_cookie(response, request, token)
    return {"ok": True}


@app.post("/auth/logout")
def logout(request: Request, response: Response, user: dict = Depends(get_current_user)):
    token_hash = request_session_hash.get()
    if user.get("is_demo"):
        demo_token = request.cookies.get(DEMO_SESSION_COOKIE_NAME, "")
        token_hash = hashlib.sha256(demo_token.encode("ascii")).hexdigest()
        request_session_hash.set(token_hash)
        request_shop_id.set(str(user["shop_id"]))
    if token_hash:
        maintenance_token = request_maintenance.set(True) if user.get("is_demo") else None
        try:
            with get_conn() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        if user.get("is_demo"):
                            cur.execute(
                                "SELECT set_config('app.session_hash', %s, true), set_config('app.shop_id', %s, true)",
                                (token_hash, str(user["shop_id"])),
                            )
                            cur.execute(
                                "UPDATE demo_sessions SET revoked_at = NOW() WHERE token_hash = %s AND shop_id = %s AND revoked_at IS NULL",
                                (token_hash, str(user["shop_id"])),
                            )
                        else:
                            cur.execute(
                                "UPDATE auth_sessions SET revoked_at = NOW() WHERE token_hash = %s AND revoked_at IS NULL",
                                (token_hash,),
                            )
        finally:
            if maintenance_token is not None:
                request_maintenance.reset(maintenance_token)
    if user.get("is_demo"):
        maintenance_token = request_maintenance.set(True)
        try:
            with get_conn() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        _cleanup_expired_demo_workspaces(cur)
        finally:
            request_maintenance.reset(maintenance_token)
        response.delete_cookie(
            key=DEMO_SESSION_COOKIE_NAME,
            path="/",
            secure=request.url.scheme == "https",
            httponly=True,
            samesite="lax",
        )
        return {"ok": True}
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        secure=request.url.scheme == "https",
        httponly=True,
        samesite="lax",
    )
    return {"ok": True}


@app.post("/auth/activate")
@app.post("/restaurants/join", include_in_schema=False)
def activate_invite(body: AuthActivateRequest, request: Request, response: Response):
    code_hash = hashlib.sha256(body.invite_code.strip().encode("utf-8")).hexdigest()
    set_invite_context(code_hash)
    request_user_email.set(body.email)
    password_hash = hash_password(body.password)
    try:
        with get_conn() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        """SELECT * FROM restaurant_invites
                           WHERE code_hash = %s AND redeemed_at IS NULL
                             AND revoked_at IS NULL AND expires_at > NOW()
                           FOR UPDATE""",
                        (code_hash,),
                    )
                    invite = cur.fetchone()
                    if not invite:
                        raise HTTPException(status_code=404, detail="Invite code is invalid, expired, or already used")
                    if not invite["invited_email"] or invite["invited_email"].strip().lower() != body.email:
                        raise HTTPException(status_code=403, detail="This invitation was issued to a different email address")

                    shop_id = str(invite["shop_id"])
                    request_shop_id.set(shop_id)
                    cur.execute("SELECT set_config('app.shop_id', %s, true)", (shop_id,))
                    cur.execute(
                        "SELECT * FROM profiles WHERE lower(email) = %s AND shop_id = %s FOR UPDATE",
                        (body.email, shop_id),
                    )
                    user = cur.fetchone()
                    if user:
                        if user["role_key"] != invite["role_key"] or user["password_hash"] is not None:
                            raise HTTPException(status_code=409, detail="This account is already active or has a different role")
                        user_id = str(user["user_id"])
                        request_user_id.set(user_id)
                        cur.execute("SELECT set_config('app.user_id', %s, true)", (user_id,))
                        cur.execute(
                            "UPDATE profiles SET password_hash = %s, preferred_language = %s WHERE user_id = %s",
                            (password_hash, body.preferred_language, user_id),
                        )
                    else:
                        user_id = str(uuid.uuid4())
                        request_user_id.set(user_id)
                        cur.execute("SELECT set_config('app.user_id', %s, true)", (user_id,))
                        cur.execute(
                            """INSERT INTO profiles (user_id, shop_id, role_key, name, email, password_hash, preferred_language)
                               VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                            (
                                user_id,
                                shop_id,
                                invite["role_key"],
                                invite["invited_name"],
                                body.email,
                                password_hash,
                                body.preferred_language,
                            ),
                        )

                    cur.execute(
                        """INSERT INTO channel_members (channel_id, user_id)
                           SELECT id, %s FROM channels WHERE shop_id = %s
                           ON CONFLICT DO NOTHING""",
                        (user_id, shop_id),
                    )
                    cur.execute("UPDATE restaurant_invites SET redeemed_at = NOW() WHERE id = %s", (invite["id"],))
                    cur.execute("SELECT * FROM profiles WHERE user_id = %s AND shop_id = %s", (user_id, shop_id))
                    user = cur.fetchone()
                    token, _ = create_session(cur, user_id, shop_id)
                    write_audit(cur, shop_id, user_id, "restaurant.member_joined", {"role": user["role_key"], "invite_id": str(invite["id"])})
    except UniqueViolation as exc:
        raise HTTPException(status_code=409, detail="This email is already associated with an account") from exc

    set_session_cookie(response, request, token)
    return {"ok": True, "restaurant_id": shop_id, "role": user["role_key"]}


@app.post("/team/invites")
def create_team_invite(body: InviteCreateRequest, user: dict = Depends(get_current_user)):
    if user.get("is_demo"):
        raise HTTPException(status_code=403, detail="Employee invitations are disabled in the public demo")
    if user["role_key"] != "owner":
        raise HTTPException(status_code=403, detail="Only an owner can invite employees")

    code = secrets.token_urlsafe(24)
    code_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()
    expires_at = datetime.now(timezone.utc) + timedelta(hours=body.expires_in_hours)
    try:
        with get_conn() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute("SELECT 1 FROM profiles WHERE lower(email) = %s", (body.email,))
                    if cur.fetchone():
                        raise HTTPException(status_code=409, detail="This email already belongs to a restaurant account")
                    cur.execute(
                        "SELECT revoke_expired_invites_for_email(%s)",
                        (body.email,),
                    )
                    cur.execute("SELECT email_has_yukti_profile(%s) AS registered", (body.email,))
                    if cur.fetchone()["registered"]:
                        raise HTTPException(status_code=409, detail="This email already belongs to a restaurant account")
                    cur.execute(
                        """INSERT INTO restaurant_invites
                           (shop_id, code_hash, role_key, created_by, expires_at, invited_name, invited_email, delivery_status)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                           RETURNING id""",
                        (
                            user["shop_id"],
                            code_hash,
                            body.role_key,
                            user["user_id"],
                            expires_at,
                            body.name,
                            body.email,
                            "code_only",
                        ),
                    )
                    invite_id = cur.fetchone()["id"]
                    write_audit(
                        cur,
                        user["shop_id"],
                        user["user_id"],
                        "team.invite_created",
                        {"invite_id": str(invite_id), "role": body.role_key, "delivery_method": "code"},
                    )
    except UniqueViolation as exc:
        raise HTTPException(status_code=409, detail="An active invitation already exists for this email") from exc

    return {
        "id": str(invite_id),
        "role": body.role_key,
        "email": body.email,
        "delivery_method": "code",
        "join_code": code,
        "email_delivery_error": None,
        "expires_at": expires_at.isoformat(),
    }

@app.get("/team")
def list_team(user: dict = Depends(get_current_user)):
    if user["role_key"] != "owner":
        raise HTTPException(status_code=403, detail="Only an owner can manage employees")
    today = shop_today_date(settings.shop_timezone)
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id, name, email, role_key, created_at FROM profiles WHERE shop_id = %s ORDER BY role_key, name", (user["shop_id"],))
            employees = cur.fetchall()
            cur.execute(
                """SELECT id, invited_name AS name, invited_email AS email, role_key, expires_at, delivery_status
                   FROM restaurant_invites
                   WHERE shop_id = %s AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()
                   ORDER BY created_at DESC""",
                (user["shop_id"],),
            )
            invitations = cur.fetchall()
            cur.execute(
                """SELECT p.user_id,
                          COALESCE(s.amount, 0.00) AS sales_today,
                          COALESCE(pay.payment_count, 0) AS payments_today
                   FROM profiles p
                   LEFT JOIN (
                       SELECT created_by, SUM(amount) AS amount
                       FROM financial_entries
                       WHERE shop_id = %s AND kind = 'sale' AND entry_date = %s
                       GROUP BY created_by
                   ) s ON s.created_by = p.user_id
                   LEFT JOIN (
                       SELECT created_by, COUNT(*) AS payment_count
                       FROM payments
                       WHERE shop_id = %s
                         AND (paid_at AT TIME ZONE %s)::date = %s
                       GROUP BY created_by
                   ) pay ON pay.created_by = p.user_id
                   WHERE p.shop_id = %s AND p.role_key = 'manager'
                   ORDER BY p.name""",
                (user["shop_id"], today, user["shop_id"], settings.shop_timezone, today, user["shop_id"]),
            )
            manager_activity = cur.fetchall()
            cur.execute(
                """SELECT p.user_id,
                          COUNT(o.id) AS orders_created,
                          COUNT(o.id) FILTER (WHERE o.status NOT IN ('served', 'paid')) AS active_orders,
                          COUNT(o.id) FILTER (WHERE o.status IN ('served', 'paid')) AS completed_orders
                   FROM profiles p
                   LEFT JOIN orders o ON o.created_by = p.user_id AND o.shop_id = p.shop_id
                   WHERE p.shop_id = %s AND p.role_key = 'waiter'
                   GROUP BY p.user_id
                   ORDER BY p.user_id""",
                (user["shop_id"],),
            )
            waiter_activity = cur.fetchall()
            cur.execute(
                """SELECT
                       COUNT(*) FILTER (WHERE status = 'new') AS incoming_orders,
                       COUNT(*) FILTER (WHERE status = 'preparing') AS preparing_orders,
                       COUNT(*) FILTER (WHERE status = 'ready') AS ready_orders
                   FROM orders
                   WHERE shop_id = %s""",
                (user["shop_id"],),
            )
            kitchen_queue = cur.fetchone()
            cur.execute("SELECT COUNT(*) AS count FROM purchase_requests WHERE shop_id = %s AND status = 'pending'", (user["shop_id"],))
            pending_purchase_requests = cur.fetchone()["count"]
            cur.execute("SELECT COUNT(*) AS count FROM actions WHERE shop_id = %s AND status = 'pending'", (user["shop_id"],))
            pending_approvals = cur.fetchone()["count"]
            return {
                "employees": employees,
                "invitations": invitations,
                "live_activity": {
                    "managers": [
                        {
                            "user_id": str(row["user_id"]),
                            "sales_today": str(round_money(Decimal(str(row["sales_today"])))),
                            "payments_today": row["payments_today"],
                        }
                        for row in manager_activity
                    ],
                    "waiters": waiter_activity,
                    "kitchen": kitchen_queue,
                    "pending_purchase_requests": pending_purchase_requests,
                    "pending_approvals": pending_approvals,
                },
            }

@app.post("/consent")
def accept_consent(
    body: ConsentRequest,
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    req_hash = hash_request("POST", "/consent", body.model_dump())
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cached = check_idempotency(cur, user, "/consent", idempotency_key, req_hash)
                if cached:
                    return cached
                now = datetime.now(timezone.utc)
                cur.execute(
                    "UPDATE profiles SET consent_version = %s, consent_accepted_at = %s WHERE user_id = %s",
                    (body.consent_version, now, user["user_id"]),
                )
                write_audit(cur, user["shop_id"], user["user_id"], "consent.accepted", {"version": body.consent_version})
                res = {"ok": True, "consent_version": body.consent_version, "consent_accepted_at": now.isoformat()}
                save_idempotency(cur, user, "/consent", idempotency_key, req_hash, 200, res)
                return res

@app.post("/livekit/token")
def livekit_token(body: LiveKitTokenRequest, user: dict = Depends(get_current_user)):
    require_consent(user)
    if not (settings.livekit_url and settings.livekit_api_key and settings.livekit_api_secret):
        return JSONResponse(status_code=503, content={"ok": False, "status": "key_not_set", "message": "LiveKit server credentials are not configured; PTT clip upload remains available."})
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM channels WHERE id = %s AND shop_id = %s", (body.channel_id, user["shop_id"]))
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Channel not found")
    room_name = f"shop-{user['shop_id']}-{body.channel_id}"
    token = api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret).with_identity(str(user["user_id"])).with_name(user["name"]).with_grants(api.VideoGrants(room_join=True, room=room_name)).to_jwt()
    return {"ok": True, "url": settings.livekit_url, "room_name": room_name, "token": token}

@app.post("/transmissions")
async def create_transmission(
    channel_id: str = Form(...),
    audio: UploadFile = File(...),
    language: str = Form(default="auto"),
    simulated_transcript: Optional[str] = Form(default=None),
    browser_transcript: Optional[str] = Form(default=None),
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_consent(user)
    if language not in {"auto", "en", "hi", "te"}:
        raise HTTPException(status_code=422, detail="Unsupported speech language. Choose English, Hindi, or Telugu.")
    if simulated_transcript and not user.get("is_demo"):
        raise HTTPException(status_code=403, detail="Simulated transcripts are only available in a public demo workspace")
    if simulated_transcript is not None and not simulated_transcript.strip():
        raise HTTPException(status_code=422, detail="The demo utterance cannot be empty.")
    if simulated_transcript and len(simulated_transcript) > 2000:
        raise HTTPException(status_code=422, detail="The demo utterance is too long.")
    raw = await audio.read(settings.max_upload_bytes + 1)
    if len(raw) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="Audio clip exceeds size limit")
    if user.get("is_demo") and len(raw) > DEMO_MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Demo audio clips must be no larger than 1 MB.")
    if not raw:
        raise HTTPException(status_code=422, detail="The uploaded audio recording is empty. Please record again.")

    req_hash = hash_request(
        "POST",
        "/transmissions",
        {
            "channel_id": channel_id,
            "audio_sha256": hashlib.sha256(raw).hexdigest(),
            "language": language,
            "sim": simulated_transcript,
            "browser_transcript": browser_transcript,
        },
    )
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM channels c JOIN channel_members cm ON cm.channel_id = c.id WHERE c.id = %s AND c.shop_id = %s AND cm.user_id = %s", (channel_id, user["shop_id"], user["user_id"]))
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Channel not found or user is not a member")
            cached = check_idempotency(cur, user, "/transmissions", idempotency_key, req_hash)
            if cached:
                return cached
            if user.get("is_demo"):
                cur.execute("SELECT COUNT(*) AS count FROM transmissions WHERE shop_id = %s", (user["shop_id"],))
                if cur.fetchone()["count"] >= DEMO_MAX_TRANSMISSIONS:
                    raise HTTPException(status_code=429, detail="This demo workspace has reached its voice activity limit. Reset the demo to continue.")
            cur.execute("SELECT * FROM products WHERE shop_id = %s", (user["shop_id"],))
            products = cur.fetchall()

    dictionary = [p["name"] for p in products] + [a for p in products for a in (p.get("aliases") or [])]
    if simulated_transcript:
        wav_bytes = raw
        duration_sec = 0.0
    else:
        wav_bytes = normalize_to_wav_16k(raw, suffix=Path(audio.filename or "clip.webm").suffix or ".webm")
        duration_sec = check_wav_duration_seconds(wav_bytes)
        logger.info(
            "Normalized audio upload: content_type=%s input_bytes=%d wav_bytes=%d sample_rate=16000 channels=1 duration=%.2fs",
            audio.content_type or "unknown",
            len(raw),
            len(wav_bytes),
            duration_sec,
        )

    if browser_transcript and browser_transcript.strip():
        transcript, detected_lang, provider_used = browser_transcript.strip(), "mixed", "browser_speech_recognition"
    elif simulated_transcript:
        transcript, detected_lang, provider_used = simulated_transcript.strip(), "mixed", "demo_text_input"
    else:
        transcript, detected_lang, provider_used = await transcribe_audio(wav_bytes, dictionary, language)

    tx_id = str(uuid.uuid4())
    storage_dir = Path(settings.audio_storage_dir)
    storage_dir.mkdir(parents=True, exist_ok=True)
    clip_path = storage_dir / f"{tx_id}.wav"
    expires_at = datetime.now(timezone.utc) + timedelta(hours=24)

    (extracted, llm_model), en_res, hi_res, te_res = await asyncio.gather(
        extract_action_from_transcript(transcript, products),
        translate_caption(transcript, "en"),
        translate_caption(transcript, "hi"),
        translate_caption(transcript, "te"),
    )
    diagnostics = build_voice_diagnostics(
        transcript, language, detected_lang, extracted, products
    )
    if extracted:
        action_permissions = {
            "create_order": "order:create",
            "update_order_status": "order:update",
            "stock_alert": "stock:alert",
            "create_purchase_request": "purchase:create",
        }
        require_permission(user, action_permissions[extracted.action_type])
        if user["role_key"] == "kitchen" and extracted.action_type == "update_order_status" and extracted.target_status == "served":
            raise HTTPException(status_code=403, detail="Kitchen staff can mark orders Preparing or Ready")
    clip_path.write_bytes(wav_bytes)
    translations = [
        {"target_language": lang, "text": result[0], "model": result[1]}
        for lang, result in zip(("en", "hi", "te"), (en_res, hi_res, te_res))
    ]

    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """INSERT INTO transmissions
                       (id, shop_id, channel_id, sender_id, audio_path, audio_expired_at, duration,
                        transcript, detected_language, provider_used, is_sample)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING *""",
                    (
                        tx_id,
                        user["shop_id"],
                        channel_id,
                        user["user_id"],
                        str(clip_path),
                        expires_at,
                        duration_sec,
                        transcript,
                        detected_lang,
                        provider_used,
                        bool(user.get("is_demo") and simulated_transcript),
                    ),
                )
                tx_row = cur.fetchone()
                tx_row.pop("audio_path", None)
                for tr in translations:
                    cur.execute(
                        """INSERT INTO transmission_translations (transmission_id, target_language, text, model)
                           VALUES (%s, %s, %s, %s)""",
                        (tx_id, tr["target_language"], tr["text"], tr["model"]),
                    )
                action_row = apply_extracted_action(cur, user, tx_id, extracted, products) if extracted else None
                write_audit(cur, user["shop_id"], user["user_id"], "transmission.created", {"transmission_id": tx_id, "provider": provider_used})
                res = {
                    "transmission": tx_row,
                    "translations": translations,
                    "action": action_row,
                    "diagnostics": diagnostics,
                    "provider_status": "key_not_set" if provider_used == "key_not_set" else "ready",
                }
                save_idempotency(cur, user, "/transmissions", idempotency_key, req_hash, 200, res)
                return JSONResponse(status_code=200, content=json.loads(json.dumps(res, default=str)))

@app.get("/transmissions")
def list_transmissions(user: dict = Depends(get_current_user)):
    require_permission(user, "transmission:view")
    with get_conn() as conn:
        with conn.cursor() as cur:
            items = fetch_recent_transmissions(cur, user["shop_id"], limit=30)
            return JSONResponse(status_code=200, content=json.loads(json.dumps({"transmissions": items}, default=str)))

@app.get("/transmissions/{transmission_id}/audio-url")
def get_transmission_audio_url(transmission_id: str, user: dict = Depends(get_current_user)):
    require_permission(user, "transmission:view")
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM transmissions WHERE id = %s AND shop_id = %s", (transmission_id, user["shop_id"]))
            tx = cur.fetchone()
            if not tx:
                raise HTTPException(status_code=404, detail="Transmission not found")
            if not tx.get("audio_path") or tx["audio_expired_at"] <= datetime.now(timezone.utc) or not Path(tx["audio_path"]).exists():
                raise HTTPException(status_code=410, detail="Audio expired after 24 hours")
            return {"audio_url": f"/transmissions/{transmission_id}/audio", "expires_at": tx["audio_expired_at"].isoformat()}

@app.get("/transmissions/{transmission_id}/audio")
def stream_transmission_audio(transmission_id: str, user: dict = Depends(get_current_user)):
    require_permission(user, "transmission:view")
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM transmissions WHERE id = %s AND shop_id = %s", (transmission_id, user["shop_id"]))
            tx = cur.fetchone()
            if not tx:
                raise HTTPException(status_code=404, detail="Transmission not found")
            if not tx.get("audio_path") or tx["audio_expired_at"] <= datetime.now(timezone.utc) or not Path(tx["audio_path"]).exists():
                raise HTTPException(status_code=410, detail="Audio expired after 24 hours")
            return FileResponse(tx["audio_path"], media_type="audio/wav", filename=f"{transmission_id}.wav")

@app.delete("/transmissions/{transmission_id}")
def delete_transmission(
    transmission_id: str,
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_permission(user, "*")
    req_hash = hash_request("DELETE", f"/transmissions/{transmission_id}", {})
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cached = check_idempotency(cur, user, f"/transmissions/{transmission_id}", idempotency_key, req_hash)
                if cached:
                    return cached
                cur.execute("SELECT * FROM transmissions WHERE id = %s AND shop_id = %s FOR UPDATE", (transmission_id, user["shop_id"]))
                tx = cur.fetchone()
                if not tx:
                    raise HTTPException(status_code=404, detail="Transmission not found")
                if tx.get("audio_path"):
                    Path(tx["audio_path"]).unlink(missing_ok=True)
                cur.execute("DELETE FROM transmissions WHERE id = %s", (transmission_id,))
                write_audit(cur, user["shop_id"], user["user_id"], "transmission.deleted", {"transmission_id": transmission_id})
                res = {"ok": True, "deleted_id": transmission_id}
                save_idempotency(cur, user, f"/transmissions/{transmission_id}", idempotency_key, req_hash, 200, res)
                return res

@app.post("/maintenance/expire-audio")
def expire_old_audio(user: dict = Depends(get_current_user)):
    require_permission(user, "*")
    now = datetime.now(timezone.utc)
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, audio_path FROM transmissions WHERE shop_id = %s AND audio_path IS NOT NULL AND audio_expired_at <= %s FOR UPDATE",
                    (user["shop_id"], now),
                )
                expired_rows = cur.fetchall()
                for row in expired_rows:
                    Path(row["audio_path"]).unlink(missing_ok=True)
                    cur.execute("UPDATE transmissions SET audio_path = NULL WHERE id = %s", (row["id"],))
                write_audit(cur, user["shop_id"], user["user_id"], "audio.retention_sweep", {"expired_count": len(expired_rows)})
                return {"ok": True, "expired_count": len(expired_rows)}

@app.post("/actions/{action_id}/approve")
def approve_action(
    action_id: str,
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_permission(user, "purchase:approve")
    req_hash = hash_request("POST", f"/actions/{action_id}/approve", {})
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cached = check_idempotency(cur, user, f"/actions/{action_id}/approve", idempotency_key, req_hash)
                if cached:
                    return cached
                cur.execute("SELECT * FROM actions WHERE id = %s AND shop_id = %s FOR UPDATE", (action_id, user["shop_id"]))
                action = cur.fetchone()
                if not action:
                    raise HTTPException(status_code=404, detail="Action not found")
                if action["status"] != "pending":
                    raise HTTPException(status_code=409, detail=f"Cannot approve action in status '{action['status']}'")
                cur.execute("UPDATE actions SET status = 'approved', applied_by = %s WHERE id = %s RETURNING *", (user["user_id"], action_id))
                updated = cur.fetchone()
                cur.execute("UPDATE purchase_requests SET status = 'approved' WHERE action_id = %s", (action_id,))
                write_audit(cur, user["shop_id"], user["user_id"], "action.approved", {"action_id": action_id})
                res = {"ok": True, "action": updated}
                save_idempotency(cur, user, f"/actions/{action_id}/approve", idempotency_key, req_hash, 200, res)
                return JSONResponse(status_code=200, content=json.loads(json.dumps(res, default=str)))

@app.post("/actions/{action_id}/reject")
def reject_action(
    action_id: str,
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_permission(user, "purchase:approve")
    req_hash = hash_request("POST", f"/actions/{action_id}/reject", {})
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cached = check_idempotency(cur, user, f"/actions/{action_id}/reject", idempotency_key, req_hash)
                if cached:
                    return cached
                cur.execute("SELECT * FROM actions WHERE id = %s AND shop_id = %s FOR UPDATE", (action_id, user["shop_id"]))
                action = cur.fetchone()
                if not action:
                    raise HTTPException(status_code=404, detail="Action not found")
                if action["status"] != "pending":
                    raise HTTPException(status_code=409, detail=f"Cannot reject action in status '{action['status']}'")
                cur.execute("UPDATE actions SET status = 'rejected', applied_by = %s WHERE id = %s RETURNING *", (user["user_id"], action_id))
                updated = cur.fetchone()
                cur.execute("UPDATE purchase_requests SET status = 'rejected' WHERE action_id = %s", (action_id,))
                write_audit(cur, user["shop_id"], user["user_id"], "action.rejected", {"action_id": action_id})
                res = {"ok": True, "action": updated}
                save_idempotency(cur, user, f"/actions/{action_id}/reject", idempotency_key, req_hash, 200, res)
                return JSONResponse(status_code=200, content=json.loads(json.dumps(res, default=str)))

@app.post("/actions/{action_id}/undo")
def undo_action(
    action_id: str,
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    req_hash = hash_request("POST", f"/actions/{action_id}/undo", {})
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cached = check_idempotency(cur, user, f"/actions/{action_id}/undo", idempotency_key, req_hash)
                if cached:
                    return cached
                cur.execute("SELECT * FROM actions WHERE id = %s AND shop_id = %s FOR UPDATE", (action_id, user["shop_id"]))
                action = cur.fetchone()
                if not action:
                    raise HTTPException(status_code=404, detail="Action not found")
                if user["role_key"] != "owner" and str(action["applied_by"]) != str(user["user_id"]):
                    raise HTTPException(status_code=403, detail="You can only undo actions you created")
                if action["status"] != "applied" or not action["undo_until"] or datetime.now(timezone.utc) > action["undo_until"]:
                    raise HTTPException(status_code=409, detail="Undo window expired or action not undoable")
                payload = action["payload"]
                if action["type"] == "create_order" and payload.get("order_id"):
                    for ingredient in payload.get("consumed_ingredients", []):
                        cur.execute("UPDATE products SET stock_qty = stock_qty + %s WHERE id = %s AND shop_id = %s", (Decimal(str(ingredient["quantity"])), ingredient["product_id"], user["shop_id"]))
                    cur.execute("DELETE FROM orders WHERE id = %s AND status != 'paid'", (payload["order_id"],))
                elif action["type"] == "update_order_status" and payload.get("order_id") and payload.get("prev_status"):
                    cur.execute("UPDATE orders SET status = %s WHERE id = %s AND status != 'paid'", (payload["prev_status"], payload["order_id"]))
                cur.execute("UPDATE actions SET status = 'undone' WHERE id = %s RETURNING *", (action_id,))
                updated = cur.fetchone()
                write_audit(cur, user["shop_id"], user["user_id"], "action.undone", {"action_id": action_id})
                res = {"ok": True, "action": updated}
                save_idempotency(cur, user, f"/actions/{action_id}/undo", idempotency_key, req_hash, 200, res)
                return JSONResponse(status_code=200, content=json.loads(json.dumps(res, default=str)))

@app.post("/orders/{order_id}/mark-paid")
def mark_order_paid(
    order_id: str,
    body: PaymentRequest = PaymentRequest(),
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_permission(user, "order:mark_paid")
    req_hash = hash_request("POST", f"/orders/{order_id}/mark-paid", body.model_dump())
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cached = check_idempotency(cur, user, f"/orders/{order_id}/mark-paid", idempotency_key, req_hash)
                if cached:
                    return cached
                cur.execute("SELECT * FROM orders WHERE id = %s AND shop_id = %s FOR UPDATE", (order_id, user["shop_id"]))
                order = cur.fetchone()
                if not order:
                    raise HTTPException(status_code=404, detail="Order not found")

                payment_amount = round_money(Decimal(str(body.amount if body.amount is not None else order["total_amount"])))
                order_amount = round_money(Decimal(str(order["total_amount"])))
                if payment_amount != order_amount:
                    raise HTTPException(status_code=422, detail="Payment amount must match the order total")

                today = shop_today_date(settings.shop_timezone)
                already_paid = order["status"] == "paid"
                payment_row = None
                if not already_paid:
                    cur.execute("UPDATE orders SET status = 'paid' WHERE id = %s", (order_id,))
                    cur.execute(
                        """INSERT INTO payments (shop_id, order_id, amount, method, paid_at, created_by)
                           VALUES (%s, %s, %s, %s, %s, %s)
                           ON CONFLICT (order_id) DO NOTHING
                           RETURNING id, method, paid_at, amount""",
                        (user["shop_id"], order_id, payment_amount, body.method, datetime.now(timezone.utc), user["user_id"]),
                    )
                    payment_row = cur.fetchone()
                    if payment_row is None:
                        already_paid = True
                    cur.execute(
                        """INSERT INTO financial_entries (shop_id, kind, category, amount, entry_date, note, source_type, source_id, created_by, is_sample)
                           VALUES (%s, 'sale', 'order_payment', %s, %s, %s, 'order', %s, %s, %s)
                           ON CONFLICT (source_type, source_id) DO NOTHING""",
                        (user["shop_id"], order["total_amount"], today, order["reference_label"], order["id"], user["user_id"], order["is_sample"]),
                    )
                    if not already_paid:
                        write_audit(cur, user["shop_id"], user["user_id"], "order.marked_paid", {"order_id": order_id, "method": body.method})

                if payment_row is None:
                    cur.execute(
                        "SELECT id, method, paid_at, amount FROM payments WHERE order_id = %s AND shop_id = %s",
                        (order_id, user["shop_id"]),
                    )
                    payment_row = cur.fetchone()

                cur.execute(
                    "SELECT COALESCE(SUM(amount), 0.00) AS total, COUNT(*) AS cnt FROM financial_entries WHERE shop_id = %s AND kind = 'sale' AND entry_date = %s",
                    (user["shop_id"], today),
                )
                today_sales_row = cur.fetchone()
                today_total = round_money(Decimal(str(today_sales_row["total"])))
                cur.execute(
                    "SELECT COALESCE(SUM(amount), 0.00) AS total FROM financial_entries WHERE shop_id = %s AND kind = 'sale' AND entry_date >= %s",
                    (user["shop_id"], today - timedelta(days=6)),
                )
                weekly_total = round_money(Decimal(str(cur.fetchone()["total"])))
                res = {
                    "ok": True,
                    "order_id": order_id,
                    "status": "paid",
                    "already_paid": already_paid,
                    "payment_id": str(payment_row["id"]) if payment_row else None,
                    "payment_method": payment_row["method"] if payment_row else body.method,
                    "paid_at": payment_row["paid_at"].isoformat() if payment_row and payment_row.get("paid_at") else None,
                    "today_sales_total": str(today_total),
                    "today_paid_orders_count": today_sales_row["cnt"],
                    "weekly_sales_total": str(weekly_total),
                }
                save_idempotency(cur, user, f"/orders/{order_id}/mark-paid", idempotency_key, req_hash, 200, res)
                return res

@app.post("/orders/{order_id}/status")
def update_order_status(
    order_id: str,
    body: OrderStatusRequest,
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_permission(user, "order:update")
    req_hash = hash_request("POST", f"/orders/{order_id}/status", body.model_dump())
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cached = check_idempotency(cur, user, f"/orders/{order_id}/status", idempotency_key, req_hash)
                if cached:
                    return cached
                cur.execute("SELECT * FROM orders WHERE id = %s AND shop_id = %s FOR UPDATE", (order_id, user["shop_id"]))
                order = cur.fetchone()
                if not order:
                    raise HTTPException(status_code=404, detail="Order not found")
                if user["role_key"] == "kitchen" and body.status == "served":
                    raise HTTPException(status_code=403, detail="Kitchen staff can mark orders Preparing or Ready")
                allowed_next = {"new": {"preparing"}, "preparing": {"ready"}, "ready": {"served"}, "served": set(), "paid": set()}
                if body.status not in allowed_next[order["status"]]:
                    raise HTTPException(status_code=409, detail=f"Cannot move order from {order['status']} to {body.status}")
                cur.execute("UPDATE orders SET status = %s WHERE id = %s RETURNING *", (body.status, order_id))
                updated = cur.fetchone()
                write_audit(cur, user["shop_id"], user["user_id"], "order.status_updated", {"order_id": order_id, "to": body.status})
                res = {"ok": True, "order": updated}
                save_idempotency(cur, user, f"/orders/{order_id}/status", idempotency_key, req_hash, 200, res)
                return JSONResponse(status_code=200, content=json.loads(json.dumps(res, default=str)))

@app.put("/inventory/{product_id}")
def update_inventory(product_id: str, body: StockUpdateRequest, user: dict = Depends(get_current_user)):
    require_permission(user, "stock:manage")
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute("UPDATE products SET stock_qty = %s, low_threshold = COALESCE(%s, low_threshold) WHERE id = %s AND shop_id = %s RETURNING *", (body.stock_qty, body.low_threshold, product_id, user["shop_id"]))
                product = cur.fetchone()
                if not product:
                    raise HTTPException(status_code=404, detail="Inventory item not found")
                write_audit(cur, user["shop_id"], user["user_id"], "inventory.adjusted", {"product_id": product_id})
                return {"ok": True, "product": product}

@app.put("/menu/{product_id}/recipe")
def update_recipe(product_id: str, body: RecipeUpdateRequest, user: dict = Depends(get_current_user)):
    require_permission(user, "stock:manage")
    ingredient_ids = [item.ingredient_product_id for item in body.ingredients]
    if len(set(ingredient_ids)) != len(ingredient_ids) or product_id in ingredient_ids:
        raise HTTPException(status_code=422, detail="Recipe ingredients must be unique and cannot include the menu item itself")
    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute("SELECT 1 FROM products WHERE id = %s AND shop_id = %s", (product_id, user["shop_id"]))
                if not cur.fetchone():
                    raise HTTPException(status_code=404, detail="Menu item not found")
                if ingredient_ids:
                    cur.execute("SELECT COUNT(*) AS count FROM products WHERE shop_id = %s AND id = ANY(%s)", (user["shop_id"], ingredient_ids))
                    if cur.fetchone()["count"] != len(ingredient_ids):
                        raise HTTPException(status_code=422, detail="Every ingredient must belong to this restaurant")
                cur.execute("DELETE FROM product_ingredients WHERE shop_id = %s AND product_id = %s", (user["shop_id"], product_id))
                for ingredient in body.ingredients:
                    cur.execute("INSERT INTO product_ingredients (shop_id, product_id, ingredient_product_id, quantity_per_item) VALUES (%s, %s, %s, %s)", (user["shop_id"], product_id, ingredient.ingredient_product_id, ingredient.quantity_per_item))
                write_audit(cur, user["shop_id"], user["user_id"], "inventory.recipe_updated", {"product_id": product_id, "ingredient_count": len(body.ingredients)})
                return {"ok": True, "product_id": product_id, "ingredient_count": len(body.ingredients)}

@app.get("/dashboard/summary")
def dashboard_summary(user: dict = Depends(get_current_user)):
    today = shop_today_date(settings.shop_timezone)
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT o.*, pay.method AS payment_method, pay.paid_at, creator.name AS created_by_name
                   FROM orders o
                   LEFT JOIN payments pay ON pay.order_id = o.id AND pay.shop_id = o.shop_id
                   LEFT JOIN profiles creator ON creator.user_id = o.created_by
                   WHERE o.shop_id = %s
                   ORDER BY o.created_at DESC
                   LIMIT 25""",
                (user["shop_id"],),
            )
            orders = cur.fetchall()
            for order in orders:
                cur.execute("SELECT p.name, oi.qty, p.unit FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = %s ORDER BY p.name", (order["id"],))
                order["items"] = cur.fetchall()
            cur.execute("SELECT id, name FROM channels WHERE shop_id = %s ORDER BY created_at", (user["shop_id"],))
            channels = cur.fetchall()
            cur.execute("SELECT * FROM products WHERE shop_id = %s ORDER BY name", (user["shop_id"],))
            products = cur.fetchall()
            cur.execute("SELECT product_id, ingredient_product_id, quantity_per_item FROM product_ingredients WHERE shop_id = %s ORDER BY product_id, ingredient_product_id", (user["shop_id"],))
            recipe_mappings = cur.fetchall()
            cur.execute("SELECT * FROM actions WHERE shop_id = %s AND status = 'pending' ORDER BY created_at DESC", (user["shop_id"],))
            pending_approvals = cur.fetchall()
            cur.execute(
                "SELECT COALESCE(SUM(amount), 0.00) AS total, COUNT(*) AS cnt FROM financial_entries WHERE shop_id = %s AND kind = 'sale' AND entry_date = %s",
                (user["shop_id"], today),
            )
            sales = cur.fetchone()
            cur.execute("SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status IN ('served', 'paid')) AS completed, COUNT(*) FILTER (WHERE status NOT IN ('served', 'paid')) AS pending FROM orders WHERE shop_id = %s", (user["shop_id"],))
            order_counts = cur.fetchone()
            cur.execute("SELECT COALESCE(SUM(amount), 0.00) AS total FROM financial_entries WHERE shop_id = %s AND kind = 'sale' AND entry_date >= %s", (user["shop_id"], today - timedelta(days=6)))
            weekly_sales = cur.fetchone()["total"]
            cur.execute("SELECT entry_date, COALESCE(SUM(amount), 0.00) AS total FROM financial_entries WHERE shop_id = %s AND kind = 'sale' AND entry_date >= %s GROUP BY entry_date ORDER BY entry_date", (user["shop_id"], today - timedelta(days=6)))
            daily_sales = cur.fetchall()
            cur.execute("SELECT p.name, SUM(oi.qty) AS quantity FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id WHERE o.shop_id = %s GROUP BY p.name ORDER BY quantity DESC, p.name", (user["shop_id"],))
            dish_sales = cur.fetchall()
            cur.execute("SELECT p.user_id, p.name, p.role_key, COUNT(t.id) AS voice_updates FROM profiles p LEFT JOIN transmissions t ON t.sender_id = p.user_id AND t.created_at >= NOW() - INTERVAL '7 days' WHERE p.shop_id = %s GROUP BY p.user_id, p.name, p.role_key ORDER BY p.role_key, p.name", (user["shop_id"],))
            employee_activity = cur.fetchall()
            cur.execute("SELECT pr.id, pr.qty, pr.needed_by, pr.status, pr.created_at, p.name AS product_name, a.applied_by FROM purchase_requests pr JOIN products p ON p.id = pr.product_id LEFT JOIN actions a ON a.id = pr.action_id WHERE pr.shop_id = %s ORDER BY pr.created_at DESC LIMIT 25", (user["shop_id"],))
            purchase_requests = cur.fetchall()
            cur.execute("SELECT COUNT(*) AS cnt FROM orders WHERE shop_id = %s AND status = 'ready'", (user["shop_id"],))
            ready_orders = cur.fetchone()["cnt"]
            management_role = user["role_key"] in {"owner", "manager"}
            recent_tx = fetch_recent_transmissions(cur, user["shop_id"], limit=15) if management_role else []
            transactions = []
            today_payment_breakdown = {"cash_total": "0.00", "upi_total": "0.00", "cash_count": 0, "upi_count": 0}
            pending_payment_summary = {"cnt": 0, "total": "0.00"}
            if management_role:
                cur.execute(
                    """SELECT pay.id, pay.order_id, o.reference_label, pay.amount, pay.method, pay.paid_at,
                              p.name AS recorded_by_name, p.role_key AS recorded_by_role, o.is_sample
                       FROM payments pay
                       JOIN orders o ON o.id = pay.order_id AND o.shop_id = pay.shop_id
                       LEFT JOIN profiles p ON p.user_id = pay.created_by
                       WHERE pay.shop_id = %s
                       ORDER BY pay.paid_at DESC
                       LIMIT 50""",
                    (user["shop_id"],),
                )
                transactions = cur.fetchall()
                cur.execute(
                    """SELECT
                           COALESCE(SUM(CASE WHEN pay.method = 'cash' THEN pay.amount ELSE 0 END), 0.00) AS cash_total,
                           COALESCE(SUM(CASE WHEN pay.method = 'upi' THEN pay.amount ELSE 0 END), 0.00) AS upi_total,
                           COUNT(*) FILTER (WHERE pay.method = 'cash') AS cash_count,
                           COUNT(*) FILTER (WHERE pay.method = 'upi') AS upi_count
                       FROM payments pay
                       WHERE pay.shop_id = %s
                         AND (pay.paid_at AT TIME ZONE %s)::date = %s""",
                    (user["shop_id"], settings.shop_timezone, today),
                )
                breakdown = cur.fetchone()
                if breakdown:
                    today_payment_breakdown = {
                        "cash_total": str(round_money(Decimal(str(breakdown["cash_total"])))),
                        "upi_total": str(round_money(Decimal(str(breakdown["upi_total"])))),
                        "cash_count": breakdown["cash_count"],
                        "upi_count": breakdown["upi_count"],
                    }
                cur.execute(
                    "SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0.00) AS total FROM orders WHERE shop_id = %s AND status != 'paid'",
                    (user["shop_id"],),
                )
                pending_row = cur.fetchone()
                if pending_row:
                    pending_payment_summary = {
                        "cnt": pending_row["cnt"],
                        "total": str(round_money(Decimal(str(pending_row["total"])))),
                    }
            if not management_role:
                for order in orders:
                    order.pop("total_amount", None)
                    order.pop("is_sample", None)
                    order.pop("payment_method", None)
                    order.pop("paid_at", None)
            return JSONResponse(
                status_code=200,
                content=json.loads(
                    json.dumps(
                        {
                            "shop_timezone": settings.shop_timezone,
                            "today_date": str(today),
                            "today_sales_total": str(round_money(Decimal(str(sales["total"])))) if management_role else "0.00",
                            "today_paid_orders_count": sales["cnt"] if management_role else 0,
                            "today_payment_breakdown": today_payment_breakdown,
                            "pending_payment_count": pending_payment_summary["cnt"],
                            "pending_payment_total": pending_payment_summary["total"],
                            "total_orders": order_counts["total"],
                            "completed_orders": order_counts["completed"],
                            "pending_orders": order_counts["pending"],
                            "weekly_sales_total": str(round_money(Decimal(str(weekly_sales)))) if management_role else "0.00",
                            "daily_sales": daily_sales if management_role else [],
                            "most_ordered_dish": dish_sales[0] if management_role and dish_sales else None,
                            "least_ordered_dish": dish_sales[-1] if management_role and dish_sales else None,
                            "employee_activity": employee_activity if management_role else [],
                            "purchase_requests": purchase_requests if management_role else [],
                            "ready_orders_count": ready_orders,
                            "orders": orders,
                            "transactions": transactions,
                            "channels": channels,
                            "products": products if management_role else [],
                            "recipe_mappings": recipe_mappings if management_role else [],
                            "pending_approvals": pending_approvals if management_role else [],
                            "recent_transmissions": recent_tx,
                        },
                        default=str,
                    )
                ),
            )
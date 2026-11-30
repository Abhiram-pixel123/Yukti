import base64
import hashlib
import hmac
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from app.db import get_conn
from app.tenant_context import request_invite_hash, request_session_hash, request_shop_id, request_user_email, request_user_id

ROLE_PERMISSIONS = {
    "owner": {"*"},
    "manager": {"order:create", "order:update", "order:mark_paid", "stock:manage", "purchase:create", "purchase:approve", "transmission:view"},
    "kitchen": {"order:update", "stock:alert"},
    "waiter": {"order:create"},
}

SESSION_COOKIE_NAME = "yukti_session"
DEMO_SESSION_COOKIE_NAME = "yukti_demo_session"
SESSION_TTL = timedelta(days=14)
DEMO_SESSION_TTL = timedelta(hours=4)
_SCRYPT_N = 2**15
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 64
_SCRYPT_MAXMEM = 64 * 1024 * 1024


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def _b64decode(value: str) -> bytes:
    return base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
        maxmem=_SCRYPT_MAXMEM,
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${_b64encode(salt)}${_b64encode(derived)}"


def verify_password(password: str, encoded_hash: Optional[str]) -> bool:
    if not encoded_hash:
        return False
    try:
        algorithm, n, r, p, salt_value, digest_value = encoded_hash.split("$")
        if algorithm != "scrypt":
            return False
        n_value, r_value, p_value = int(n), int(r), int(p)
        if (n_value, r_value, p_value) != (_SCRYPT_N, _SCRYPT_R, _SCRYPT_P):
            return False
        salt = _b64decode(salt_value)
        expected = _b64decode(digest_value)
        if len(salt) != 16 or len(expected) != _SCRYPT_DKLEN:
            return False
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=n_value,
            r=r_value,
            p=p_value,
            dklen=len(expected),
            maxmem=_SCRYPT_MAXMEM,
        )
    except (ValueError, TypeError, UnicodeError):
        return False
    return hmac.compare_digest(actual, expected)


_DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


def verify_password_or_dummy(password: str, encoded_hash: Optional[str]) -> bool:
    if encoded_hash is None:
        verify_password(password, _DUMMY_PASSWORD_HASH)
        return False
    return verify_password(password, encoded_hash)


def create_session(cur, user_id: str, shop_id: str) -> tuple[str, datetime]:
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    expires_at = datetime.now(timezone.utc) + SESSION_TTL
    cur.execute(
        "INSERT INTO auth_sessions (token_hash, user_id, shop_id, expires_at) VALUES (%s, %s, %s, %s)",
        (token_hash, user_id, shop_id, expires_at),
    )
    return token, expires_at


def set_invite_context(code_hash: str) -> None:
    request_invite_hash.set(code_hash)


def _is_https_request(request: Request) -> bool:
    forwarded_proto = request.headers.get("x-forwarded-proto", "")
    first_proto = forwarded_proto.split(",")[0].strip().lower() if forwarded_proto else ""
    return request.url.scheme == "https" or first_proto == "https"


def _cookie_security_params(request: Request) -> tuple[bool, str]:
    is_https = _is_https_request(request)
    # Cross-site Railway frontend/backend domains require SameSite=None + Secure over HTTPS.
    return (True, "none") if is_https else (False, "lax")


def clear_demo_session_cookie(response: Response, request: Request) -> None:
    secure, samesite = _cookie_security_params(request)
    response.delete_cookie(
        key=DEMO_SESSION_COOKIE_NAME,
        path="/",
        secure=secure,
        httponly=True,
        samesite=samesite,
    )


def clear_session_cookie(response: Response, request: Request) -> None:
    secure, samesite = _cookie_security_params(request)
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        secure=secure,
        httponly=True,
        samesite=samesite,
    )


def set_session_cookie(response: Response, request: Request, token: str) -> None:
    secure, samesite = _cookie_security_params(request)
    clear_demo_session_cookie(response, request)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=int(SESSION_TTL.total_seconds()),
        httponly=True,
        secure=secure,
        samesite=samesite,
        path="/",
    )


def set_demo_session_cookie(response: Response, request: Request, token: str) -> None:
    secure, samesite = _cookie_security_params(request)
    response.set_cookie(
        key=DEMO_SESSION_COOKIE_NAME,
        value=token,
        max_age=int(DEMO_SESSION_TTL.total_seconds()),
        httponly=True,
        secure=secure,
        samesite=samesite,
        path="/",
    )


def _load_session_user(token_hash: str) -> dict:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT user_id, shop_id
                   FROM auth_sessions
                   WHERE token_hash = %s AND revoked_at IS NULL AND expires_at > NOW()""",
                (token_hash,),
            )
            session = cur.fetchone()
            if not session:
                raise HTTPException(status_code=401, detail="Your session has expired. Sign in again")

            user_id = str(session["user_id"])
            shop_id = str(session["shop_id"])
            request_user_id.set(user_id)
            request_shop_id.set(shop_id)
            cur.execute(
                "SELECT set_config('app.user_id', %s, true), set_config('app.shop_id', %s, true)",
                (user_id, shop_id),
            )
            cur.execute(
                "SELECT * FROM profiles WHERE user_id = %s AND shop_id = %s",
                (user_id, shop_id),
            )
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=401, detail="This account is no longer active")
            return user


def _load_demo_session_user(token_hash: str) -> dict:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT id, shop_id, owner_user_id, active_user_id
                   FROM demo_sessions
                   WHERE token_hash = %s AND revoked_at IS NULL AND expires_at > NOW()""",
                (token_hash,),
            )
            session = cur.fetchone()
            if not session:
                raise HTTPException(status_code=401, detail="Your demo session has expired. Start a new demo.")

            user_id = str(session["active_user_id"])
            shop_id = str(session["shop_id"])
            request_user_id.set(user_id)
            request_shop_id.set(shop_id)
            cur.execute(
                "SELECT set_config('app.user_id', %s, true), set_config('app.shop_id', %s, true)",
                (user_id, shop_id),
            )
            cur.execute(
                "SELECT * FROM profiles WHERE user_id = %s AND shop_id = %s",
                (user_id, shop_id),
            )
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=401, detail="This demo identity is no longer active")
            user["is_demo"] = True
            user["demo_session_id"] = str(session["id"])
            user["demo_owner_user_id"] = str(session["owner_user_id"]) if "owner_user_id" in session else None
            return user


async def get_current_user(request: Request) -> dict:
    is_demo = bool(request.cookies.get(DEMO_SESSION_COOKIE_NAME))
    token = request.cookies.get(DEMO_SESSION_COOKIE_NAME, "") if is_demo else request.cookies.get(SESSION_COOKIE_NAME, "")
    if len(token) != 43 or not token.isascii() or any(char not in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_" for char in token):
        raise HTTPException(status_code=401, detail="Your demo session is invalid" if is_demo else "Sign in to continue")

    token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    request_session_hash.set(token_hash)
    loader = _load_demo_session_user if is_demo else _load_session_user
    user = await run_in_threadpool(loader, token_hash)
    user.setdefault("is_demo", False)
    request_user_id.set(str(user["user_id"]))
    request_shop_id.set(str(user["shop_id"]))
    request_user_email.set(user["email"])
    return user


def require_consent(user: dict) -> None:
    if not user.get("consent_version") or not user.get("consent_accepted_at"):
        raise HTTPException(status_code=403, detail="Consent required before voice capture")


def require_permission(user: dict, permission: str) -> None:
    perms = ROLE_PERMISSIONS.get(user["role_key"], set())
    if "*" not in perms and permission not in perms:
        raise HTTPException(status_code=403, detail=f"Role '{user['role_key']}' lacks permission '{permission}'")


FORBIDDEN_AUDIT_KEYS = {
    "audio",
    "audio_path",
    "audio_bytes",
    "transcript",
    "simulated_transcript",
    "browser_transcript",
    "translations",
    "text",
}


def _sanitize_audit_detail(value):
    if isinstance(value, dict):
        return {
            k: _sanitize_audit_detail(v)
            for k, v in value.items()
            if str(k).lower() not in FORBIDDEN_AUDIT_KEYS
        }
    if isinstance(value, list):
        return [_sanitize_audit_detail(item) for item in value]
    return value


def write_audit(cur, shop_id: str, actor_id: Optional[str], event: str, detail: dict) -> None:
    sanitized = _sanitize_audit_detail(detail or {})
    cur.execute(
        "INSERT INTO audit_log (shop_id, actor_id, event, detail) VALUES (%s, %s, %s, %s::jsonb)",
        (shop_id, actor_id, event, json.dumps(sanitized, default=str)),
    )


def hash_request(method: str, path: str, payload: dict) -> str:
    canonical = json.dumps({"m": method, "p": path, "b": payload}, sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

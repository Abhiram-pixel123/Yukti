import hashlib
import json
from typing import Optional
from fastapi import Header, HTTPException
from app.db import get_conn

ROLE_PERMISSIONS = {
    "owner": {"*"},
    "manager": {"order:create", "order:update", "order:mark_paid", "stock:alert", "purchase:create", "purchase:approve"},
    "kitchen": {"order:update", "stock:alert", "purchase:create"},
    "waiter": {"order:create", "order:update", "order:mark_paid"},
}

def get_current_user(
    authorization: Optional[str] = Header(default=None),
    x_demo_role: Optional[str] = Header(default=None),
) -> dict:
    # Supports local demo role header or Bearer token matching user_id/email so zero-key boot works out of the box
    role = (x_demo_role or "").strip().lower()
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()

    with get_conn() as conn:
        with conn.cursor() as cur:
            if role:
                cur.execute("SELECT * FROM profiles WHERE role_key = %s LIMIT 1", (role,))
            elif token:
                cur.execute(
                    "SELECT * FROM profiles WHERE user_id::text = %s OR email = %s LIMIT 1",
                    (token, token),
                )
            else:
                raise HTTPException(status_code=401, detail="Missing authentication header")
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=401, detail="Invalid user or role")
            return user

def require_consent(user: dict) -> None:
    if not user.get("consent_version") or not user.get("consent_accepted_at"):
        raise HTTPException(status_code=403, detail="Consent required before voice capture")

def require_permission(user: dict, permission: str) -> None:
    perms = ROLE_PERMISSIONS.get(user["role_key"], set())
    if "*" not in perms and permission not in perms:
        raise HTTPException(status_code=403, detail=f"Role '{user['role_key']}' lacks permission '{permission}'")

def write_audit(cur, shop_id: str, actor_id: Optional[str], event: str, detail: dict) -> None:
    # Metadata-only audit logging: never include audio, transcripts, or translations
    cur.execute(
        "INSERT INTO audit_log (shop_id, actor_id, event, detail) VALUES (%s, %s, %s, %s::jsonb)",
        (shop_id, actor_id, event, json.dumps(detail)),
    )

def hash_request(method: str, path: str, payload: dict) -> str:
    canonical = json.dumps({"m": method, "p": path, "b": payload}, sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
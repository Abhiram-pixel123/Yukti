import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import logging
from pathlib import Path
from typing import Optional
import uuid

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from app.ai import extract_action_from_transcript, translate_caption
from app.config import settings
from app.db import get_conn
from app.schemas import ConsentRequest, LiveKitTokenRequest
from app.security import get_current_user, hash_request, require_consent, require_permission, write_audit
from app.services import apply_extracted_action, round_money, shop_today_date
from app.speech import check_wav_duration_seconds, normalize_to_wav_16k, transcribe_audio

logging.getLogger("uvicorn.access").setLevel(logging.WARNING)

app = FastAPI(title="Yukti Backend", version="0.2.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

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
            "wispr_flow": "configured" if settings.wispr_api_key else "key_not_set",
            "fallback_stt": "configured" if settings.fallback_stt_api_key else "key_not_set",
            "llm": "configured" if settings.llm_api_key else "key_not_set",
            "livekit": "configured" if (settings.livekit_url and settings.livekit_api_key) else "key_not_set",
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
        return {"ok": False, "status": "key_not_set", "message": "LiveKit keys not set; using PTT clip upload mode."}
    return {"ok": True, "url": settings.livekit_url, "room_name": f"shop-{user['shop_id']}-{body.channel_id}", "token": "livekit-token-placeholder"}

@app.post("/transmissions")
async def create_transmission(
    channel_id: str = Form(...),
    audio: UploadFile = File(...),
    simulated_transcript: Optional[str] = Form(default=None),
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_consent(user)
    raw = await audio.read()
    if len(raw) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="Audio clip exceeds size limit")

    req_hash = hash_request("POST", "/transmissions", {"channel_id": channel_id, "bytes": len(raw), "sim": simulated_transcript})
    with get_conn() as conn:
        with conn.cursor() as cur:
            cached = check_idempotency(cur, user, "/transmissions", idempotency_key, req_hash)
            if cached:
                return cached
            cur.execute("SELECT * FROM products WHERE shop_id = %s", (user["shop_id"],))
            products = cur.fetchall()

    dictionary = [p["name"] for p in products] + [a for p in products for a in (p.get("aliases") or [])]
    wav_bytes = normalize_to_wav_16k(raw, suffix=Path(audio.filename or "clip.webm").suffix or ".webm")
    duration_sec = check_wav_duration_seconds(wav_bytes)

    if simulated_transcript:
        transcript, detected_lang, provider_used = simulated_transcript.strip(), "mixed", "demo_text_input"
    else:
        transcript, detected_lang, provider_used = await transcribe_audio(wav_bytes, dictionary)

    tx_id = str(uuid.uuid4())
    storage_dir = Path(settings.audio_storage_dir)
    storage_dir.mkdir(parents=True, exist_ok=True)
    clip_path = storage_dir / f"{tx_id}.wav"
    clip_path.write_bytes(wav_bytes)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=24)

    (extracted, llm_model), en_res, hi_res, te_res = await asyncio.gather(
        extract_action_from_transcript(transcript, products),
        translate_caption(transcript, "en"),
        translate_caption(transcript, "hi"),
        translate_caption(transcript, "te"),
    )
    translations = [
        {"target_language": lang, "text": result[0], "model": result[1]}
        for lang, result in zip(("en", "hi", "te"), (en_res, hi_res, te_res))
    ]

    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """INSERT INTO transmissions (id, shop_id, channel_id, sender_id, audio_path, audio_expired_at, duration, transcript, detected_language, provider_used)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING *""",
                    (tx_id, user["shop_id"], channel_id, user["user_id"], str(clip_path), expires_at, duration_sec, transcript, detected_lang, provider_used),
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
                    "provider_status": "key_not_set" if provider_used == "key_not_set" else "ready",
                }
                save_idempotency(cur, user, "/transmissions", idempotency_key, req_hash, 200, res)
                return JSONResponse(status_code=200, content=json.loads(json.dumps(res, default=str)))

@app.get("/transmissions")
def list_transmissions(user: dict = Depends(get_current_user)):
    with get_conn() as conn:
        with conn.cursor() as cur:
            items = fetch_recent_transmissions(cur, user["shop_id"], limit=30)
            return JSONResponse(status_code=200, content=json.loads(json.dumps({"transmissions": items}, default=str)))

@app.get("/transmissions/{transmission_id}/audio-url")
def get_transmission_audio_url(transmission_id: str, user: dict = Depends(get_current_user)):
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
                if action["status"] != "applied" or not action["undo_until"] or datetime.now(timezone.utc) > action["undo_until"]:
                    raise HTTPException(status_code=409, detail="Undo window expired or action not undoable")
                payload = action["payload"]
                if action["type"] == "create_order" and payload.get("order_id"):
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
    user: dict = Depends(get_current_user),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    require_permission(user, "order:mark_paid")
    req_hash = hash_request("POST", f"/orders/{order_id}/mark-paid", {})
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

                today = shop_today_date(settings.shop_timezone)
                if order["status"] != "paid":
                    cur.execute("UPDATE orders SET status = 'paid' WHERE id = %s", (order_id,))
                    cur.execute(
                        """INSERT INTO financial_entries (shop_id, kind, category, amount, entry_date, note, source_type, source_id, created_by, is_sample)
                           VALUES (%s, 'sale', 'order_payment', %s, %s, %s, 'order', %s, %s, %s)
                           ON CONFLICT (source_type, source_id) DO NOTHING""",
                        (user["shop_id"], order["total_amount"], today, order["reference_label"], order["id"], user["user_id"], order["is_sample"]),
                    )
                    write_audit(cur, user["shop_id"], user["user_id"], "order.marked_paid", {"order_id": order_id})

                cur.execute(
                    "SELECT COALESCE(SUM(amount), 0.00) AS total FROM financial_entries WHERE shop_id = %s AND kind = 'sale' AND entry_date = %s",
                    (user["shop_id"], today),
                )
                today_total = round_money(Decimal(str(cur.fetchone()["total"])))
                res = {"ok": True, "order_id": order_id, "status": "paid", "today_sales_total": str(today_total)}
                save_idempotency(cur, user, f"/orders/{order_id}/mark-paid", idempotency_key, req_hash, 200, res)
                return res

@app.get("/dashboard/summary")
def dashboard_summary(user: dict = Depends(get_current_user)):
    today = shop_today_date(settings.shop_timezone)
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM orders WHERE shop_id = %s ORDER BY created_at DESC LIMIT 25", (user["shop_id"],))
            orders = cur.fetchall()
            cur.execute("SELECT * FROM products WHERE shop_id = %s ORDER BY name", (user["shop_id"],))
            products = cur.fetchall()
            cur.execute("SELECT * FROM actions WHERE shop_id = %s AND status = 'pending' ORDER BY created_at DESC", (user["shop_id"],))
            pending_approvals = cur.fetchall()
            cur.execute(
                "SELECT COALESCE(SUM(amount), 0.00) AS total, COUNT(*) AS cnt FROM financial_entries WHERE shop_id = %s AND kind = 'sale' AND entry_date = %s",
                (user["shop_id"], today),
            )
            sales = cur.fetchone()
            recent_tx = fetch_recent_transmissions(cur, user["shop_id"], limit=15)
            return JSONResponse(
                status_code=200,
                content=json.loads(
                    json.dumps(
                        {
                            "shop_timezone": settings.shop_timezone,
                            "today_date": str(today),
                            "today_sales_total": str(round_money(Decimal(str(sales["total"])))),
                            "today_paid_orders_count": sales["cnt"],
                            "orders": orders,
                            "products": products,
                            "pending_approvals": pending_approvals,
                            "recent_transmissions": recent_tx,
                        },
                        default=str,
                    )
                ),
            )
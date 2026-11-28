from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo
from fastapi import HTTPException
from app.schemas import ExtractedAction
from app.security import write_audit

def round_money(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

def shop_today_date(tz_name: str):
    return datetime.now(ZoneInfo(tz_name)).date()

def match_product(products: list[dict], name: str | None) -> dict | None:
    if not name:
        return None
    q = name.strip().lower()
    for p in products:
        if p["name"].lower() == q or any(a.lower() == q for a in (p.get("aliases") or [])):
            return p
    for p in products:
        if q in p["name"].lower() or any(q in a.lower() for a in (p.get("aliases") or [])):
            return p
    return None

def apply_extracted_action(cur, user: dict, transmission_id: str, extracted: ExtractedAction, products: list[dict]) -> dict:
    shop_id = user["shop_id"]
    now_utc = datetime.now(timezone.utc)

    # Low-confidence or missing slots -> Hold
    if extracted.confidence < 0.65:
        question = extracted.clarification_question or "Please repeat with exact item name, quantity, and table."
        cur.execute(
            """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by)
               VALUES (%s, %s, %s, %s::jsonb, 'Hold', 'held', %s) RETURNING *""",
            (shop_id, transmission_id, extracted.action_type, extracted.model_dump_json(), user["user_id"]),
        )
        row = cur.fetchone()
        write_audit(cur, shop_id, user["user_id"], "action.held", {"action_id": str(row["id"])})
        return row

    if extracted.action_type == "create_order":
        prod = match_product(products, extracted.product_name)
        if not prod or not extracted.table_label or not extracted.quantity:
            cur.execute(
                """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by)
                   VALUES (%s, %s, 'create_order', %s::jsonb, 'Hold', 'held', %s) RETURNING *""",
                (shop_id, transmission_id, extracted.model_dump_json(), user["user_id"]),
            )
            return cur.fetchone()

        qty = Decimal(str(extracted.quantity)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
        unit_price = Decimal(str(prod["unit_price"]))
        total_amount = round_money(qty * unit_price)

        cur.execute(
            """INSERT INTO orders (shop_id, reference_label, status, total_amount, is_sample)
               VALUES (%s, %s, 'new', %s, FALSE) RETURNING *""",
            (shop_id, extracted.table_label, total_amount),
        )
        order = cur.fetchone()
        cur.execute(
            """INSERT INTO order_items (order_id, product_id, qty, unit_price)
               VALUES (%s, %s, %s, %s)""",
            (order["id"], prod["id"], qty, unit_price),
        )
        undo_until = now_utc + timedelta(seconds=30)
        payload = {**extracted.model_dump(), "order_id": str(order["id"]), "product_id": str(prod["id"]), "total_amount": str(total_amount)}
        cur.execute(
            """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by, undo_until)
               VALUES (%s, %s, 'create_order', %s::jsonb, 'Green', 'applied', %s, %s) RETURNING *""",
            (shop_id, transmission_id, __import__("json").dumps(payload), user["user_id"], undo_until),
        )
        action = cur.fetchone()
        write_audit(cur, shop_id, user["user_id"], "order.created_by_voice", {"order_id": str(order["id"]), "action_id": str(action["id"])})
        return action

    if extracted.action_type == "update_order_status":
        if not extracted.table_label or not extracted.target_status:
            cur.execute(
                """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by)
                   VALUES (%s, %s, 'update_order_status', %s::jsonb, 'Hold', 'held', %s) RETURNING *""",
                (shop_id, transmission_id, extracted.model_dump_json(), user["user_id"]),
            )
            return cur.fetchone()

        cur.execute(
            """SELECT * FROM orders WHERE shop_id = %s AND LOWER(reference_label) LIKE %s AND status != 'paid'
               ORDER BY created_at DESC LIMIT 1 FOR UPDATE""",
            (shop_id, f"%{extracted.table_label.lower()}%"),
        )
        order = cur.fetchone()
        if not order:
            raise HTTPException(status_code=404, detail=f"No open order found for {extracted.table_label}")

        prev_status = order["status"]
        cur.execute("UPDATE orders SET status = %s WHERE id = %s", (extracted.target_status, order["id"]))
        undo_until = now_utc + timedelta(seconds=30)
        payload = {**extracted.model_dump(), "order_id": str(order["id"]), "prev_status": prev_status}
        cur.execute(
            """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by, undo_until)
               VALUES (%s, %s, 'update_order_status', %s::jsonb, 'Green', 'applied', %s, %s) RETURNING *""",
            (shop_id, transmission_id, __import__("json").dumps(payload), user["user_id"], undo_until),
        )
        action = cur.fetchone()
        write_audit(cur, shop_id, user["user_id"], "order.status_updated", {"order_id": str(order["id"]), "to": extracted.target_status})
        return action

    if extracted.action_type == "stock_alert":
        cur.execute(
            """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by)
               VALUES (%s, %s, 'stock_alert', %s::jsonb, 'Amber', 'applied', %s) RETURNING *""",
            (shop_id, transmission_id, extracted.model_dump_json(), user["user_id"]),
        )
        action = cur.fetchone()
        write_audit(cur, shop_id, user["user_id"], "stock.alert_recorded", {"action_id": str(action["id"])})
        return action

    # Red tier: create_purchase_request (always requires human Owner/Manager approval)
    prod = match_product(products, extracted.product_name)
    if not prod or not extracted.quantity:
        cur.execute(
            """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by)
               VALUES (%s, %s, 'create_purchase_request', %s::jsonb, 'Hold', 'held', %s) RETURNING *""",
            (shop_id, transmission_id, extracted.model_dump_json(), user["user_id"]),
        )
        return cur.fetchone()

    qty = Decimal(str(extracted.quantity)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
    cur.execute(
        """INSERT INTO actions (shop_id, transmission_id, type, payload, tier, status, applied_by)
           VALUES (%s, %s, 'create_purchase_request', %s::jsonb, 'Red', 'pending', %s) RETURNING *""",
        (shop_id, transmission_id, extracted.model_dump_json(), user["user_id"]),
    )
    action = cur.fetchone()
    cur.execute(
        """INSERT INTO purchase_requests (shop_id, action_id, product_id, qty, needed_by, status)
           VALUES (%s, %s, %s, %s, %s, 'pending')""",
        (shop_id, action["id"], prod["id"], qty, extracted.needed_by),
    )
    write_audit(cur, shop_id, user["user_id"], "purchase_request.pending", {"action_id": str(action["id"])})
    return action
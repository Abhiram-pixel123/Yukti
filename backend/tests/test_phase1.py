import uuid
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)

def test_health_boots_without_keys():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True

def test_waiter_blocked_without_consent_and_cannot_approve():
    # Waiter starts without consent in seed.sql
    r = client.post(
        "/transmissions",
        headers={"X-Demo-Role": "waiter", "Idempotency-Key": str(uuid.uuid4())},
        data={"channel_id": "33333333-3333-3333-3333-333333333301"},
        files={"audio": ("test.wav", b"RIFF0000WAVEfmt ", "audio/wav")},
    )
    assert r.status_code == 403

    # Waiter cannot approve purchase requests
    r2 = client.post(
        f"/actions/{uuid.uuid4()}/approve",
        headers={"X-Demo-Role": "waiter", "Idempotency-Key": str(uuid.uuid4())},
    )
    assert r2.status_code == 403

def test_mark_paid_idempotent_and_reconciles():
    order_id = "55555555-5555-5555-5555-555555555501"
    k1 = str(uuid.uuid4())
    r1 = client.post(f"/orders/{order_id}/mark-paid", headers={"X-Demo-Role": "manager", "Idempotency-Key": k1})
    assert r1.status_code == 200
    assert r1.json()["today_sales_total"] == "525.00"

    # Second call with a new key still must not double-count the sale
    r2 = client.post(f"/orders/{order_id}/mark-paid", headers={"X-Demo-Role": "manager", "Idempotency-Key": str(uuid.uuid4())})
    assert r2.status_code == 200
    assert r2.json()["today_sales_total"] == "525.00"
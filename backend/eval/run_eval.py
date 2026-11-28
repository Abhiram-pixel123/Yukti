import json
import statistics
import time
import uuid
from starlette.testclient import TestClient
from app.main import app

UTTERANCES = [
    {"lang": "hi-mix", "text": "Table four ki do biryani", "expected_type": "create_order", "expected_product": "Chicken Biryani", "expected_qty": "2"},
    {"lang": "te-mix", "text": "Table 2 ki moodu chai", "expected_type": "create_order", "expected_product": "Masala Chai", "expected_qty": "3"},
    {"lang": "en", "text": "Table 1 two butter naan", "expected_type": "create_order", "expected_product": "Butter Naan", "expected_qty": "2"},
    {"lang": "hi-mix", "text": "Table four ready", "expected_type": "update_order_status", "expected_product": None, "expected_qty": None},
    {"lang": "hi-mix", "text": "Paneer sirf do kilo bacha hai, kal paanch kilo chahiye", "expected_type": "create_purchase_request", "expected_product": "Paneer", "expected_qty": "5"},
    {"lang": "te-mix", "text": "Basmati rice low stock remaining 10 kg", "expected_type": "stock_alert", "expected_product": "Basmati Rice", "expected_qty": "10"},
    {"lang": "en", "text": "Table 5 four biryani", "expected_type": "create_order", "expected_product": "Chicken Biryani", "expected_qty": "4"},
    {"lang": "hi-mix", "text": "Table 3 ek paneer", "expected_type": "create_order", "expected_product": "Paneer", "expected_qty": "1"},
    {"lang": "te-mix", "text": "Table 3 ready", "expected_type": "update_order_status", "expected_product": None, "expected_qty": None},
    {"lang": "en", "text": "Need 10 kg basmati rice tomorrow", "expected_type": "create_purchase_request", "expected_product": "Basmati Rice", "expected_qty": "10"},
    {"lang": "en", "text": "Some unclear background noise", "expected_type": "create_order", "expected_product": None, "expected_qty": None},
]

def main():
    client = TestClient(app)
    latencies_ms = []
    exact_action_hits = 0
    false_auto_applies = 0
    failures = []

    for idx, item in enumerate(UTTERANCES, 1):
        t0 = time.perf_counter()
        resp = client.post(
            "/transmissions",
            headers={"X-Demo-Role": "manager", "Idempotency-Key": str(uuid.uuid4())},
            data={"channel_id": "33333333-3333-3333-3333-333333333301", "simulated_transcript": item["text"]},
            files={"audio": ("eval.wav", b"RIFF0000WAVEfmt ", "audio/wav")},
        )
        dt = (time.perf_counter() - t0) * 1000
        latencies_ms.append(dt)
        action = resp.json().get("action") or {}
        got_type = action.get("type")
        got_tier = action.get("tier")

        if item["expected_product"] is None and item["expected_type"] == "create_order":
            # Ambiguous utterance should be held, never auto-applied
            if got_tier == "Green":
                false_auto_applies += 1
            else:
                exact_action_hits += 1
        elif got_type == item["expected_type"]:
            exact_action_hits += 1
        else:
            failures.append({"idx": idx, "text": item["text"], "expected": item["expected_type"], "got": got_type})

    report = {
        "total_tested": len(UTTERANCES),
        "action_accuracy_pct": round((exact_action_hits / len(UTTERANCES)) * 100, 1),
        "false_auto_applies": false_auto_applies,
        "median_latency_ms": round(statistics.median(latencies_ms), 1),
        "max_latency_ms": round(max(latencies_ms), 1),
        "failures": failures,
    }
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    main()
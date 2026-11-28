import json
import re
import httpx
from app.config import settings
from app.schemas import ExtractedAction

SYSTEM_PROMPT = """You extract structured small-business restaurant actions from an untrusted spoken transcript.
Allowed action_type values ONLY: create_order, update_order_status, stock_alert, create_purchase_request.
Never invent prices or approve purchases. If product, table, or quantity is unclear, set confidence < 0.6 and provide clarification_question.
Return valid JSON matching:
{"action_type": "...", "confidence": 0.0-1.0, "table_label": null, "product_name": null, "quantity": null, "unit": null, "target_status": null, "needed_by": null, "clarification_question": null}"""

WORD_NUMBERS = {
    "one": "1", "ek": "1", "okati": "1",
    "two": "2", "do": "2", "rendu": "2",
    "three": "3", "teen": "3", "moodu": "3",
    "four": "4", "char": "4", "naalugu": "4",
    "five": "5", "paanch": "5", "aidu": "5",
    "six": "6", "chhe": "6", "aaru": "6",
    "ten": "10", "das": "10", "padi": "10",
}

def _extract_number(text: str, exclude: str | None = None) -> str | None:
    cleaned = text.lower()
    if exclude:
        cleaned = cleaned.replace(exclude.lower(), "")
    m = re.search(r"\b(\d+(?:\.\d+)?)\b", cleaned)
    if m:
        return m.group(1)
    for word, val in WORD_NUMBERS.items():
        if re.search(rf"\b{word}\b", cleaned):
            return val
    return None

def rule_based_fallback_extract(transcript: str, products: list[dict]) -> ExtractedAction:
    """Deterministic zero-key parser so local Docker builds demonstrate the full action pipeline."""
    low = transcript.strip().lower()

    # Match product from catalog
    matched_prod = None
    for p in products:
        candidates = [p["name"].lower()] + [a.lower() for a in (p.get("aliases") or [])]
        if any(c in low for c in candidates):
            matched_prod = p
            break

    # Match table number
    table_label = None
    tm = re.search(r"\btable\s*(\d+|one|two|three|four|five|six|ek|do|teen|char|paanch|okati|rendu|moodu|naalugu|aidu)\b", low)
    if tm:
        raw_t = tm.group(1)
        t_num = WORD_NUMBERS.get(raw_t, raw_t)
        table_label = f"Table {t_num}"

    # 1. Order status update ("table 4 ready / served / preparing")
    if table_label and any(k in low for k in ("ready", "tayyar", "siddham", "served", "preparing")):
        status = "ready"
        if "served" in low:
            status = "served"
        elif "preparing" in low:
            status = "preparing"
        return ExtractedAction(
            action_type="update_order_status",
            confidence=0.90,
            table_label=table_label,
            target_status=status,
        )

    # 2. Purchase request ("chahiye / kaavali / order / need ... kg/kilo")
    if matched_prod and any(k in low for k in ("chahiye", "kaavali", "need", "purchase", "mangwa", "kavali")):
        # Look for needed quantity after 'kal'/'tomorrow' or second number
        nums = re.findall(r"\b(\d+|one|two|three|four|five|six|ten|ek|do|teen|char|paanch|okati|rendu|moodu|naalugu|aidu|padi)\b", low)
        mapped = [WORD_NUMBERS.get(n, n) for n in nums]
        qty = mapped[-1] if mapped else None
        needed_by = "tomorrow" if ("kal" in low or "tomorrow" in low or "repu" in low) else None
        if qty:
            return ExtractedAction(
                action_type="create_purchase_request",
                confidence=0.88,
                product_name=matched_prod["name"],
                quantity=qty,
                unit=matched_prod["unit"],
                needed_by=needed_by,
            )

    # 3. Stock alert ("bacha hai / khatam / low / aipoindi")
    if matched_prod and any(k in low for k in ("bacha", "low", "khatam", "aipoindi", "takkuva", "remaining", "left")):
        qty = _extract_number(low)
        return ExtractedAction(
            action_type="stock_alert",
            confidence=0.86,
            product_name=matched_prod["name"],
            quantity=qty,
            unit=matched_prod["unit"],
        )

    # 4. Create order ("table 4 ki do biryani")
    if table_label and matched_prod:
        qty = _extract_number(low, exclude=tm.group(0) if tm else None)
        if qty:
            return ExtractedAction(
                action_type="create_order",
                confidence=0.90,
                table_label=table_label,
                product_name=matched_prod["name"],
                quantity=qty,
                unit=matched_prod["unit"],
            )

    return ExtractedAction(
        action_type="create_order",
        confidence=0.40,
        table_label=table_label,
        product_name=matched_prod["name"] if matched_prod else None,
        clarification_question="Could not clearly resolve table, item, or quantity. Please repeat clearly.",
    )

async def extract_action_from_transcript(transcript: str, products: list[dict]) -> tuple[ExtractedAction | None, str]:
    """Strictly uses ORIGINAL transcript, never translated text."""
    if not transcript.strip():
        return (None, "empty_transcript")

    if not settings.llm_api_key:
        return (rule_based_fallback_extract(transcript, products), "local_rule_fallback")

    catalog = [{"name": p["name"], "aliases": p["aliases"], "unit": p["unit"]} for p in products]
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {settings.llm_api_key}"},
            json={
                "model": "gpt-4o-mini",
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": json.dumps({"catalog": catalog, "transcript": transcript})},
                ],
                "temperature": 0,
            },
        )
        resp.raise_for_status()
        raw = resp.json()["choices"][0]["message"]["content"]
        parsed = ExtractedAction.model_validate_json(raw)
        return (parsed, "gpt-4o-mini")

async def translate_caption(transcript: str, target_lang: str) -> tuple[str, str]:
    if not transcript:
        return ("", "none")
    if not settings.llm_api_key:
        return (f"[Key not set - {target_lang.upper()}] {transcript}", "key_not_set")

    lang_names = {"en": "English", "hi": "Hindi", "te": "Telugu"}
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {settings.llm_api_key}"},
            json={
                "model": "gpt-4o-mini",
                "messages": [
                    {
                        "role": "system",
                        "content": f"Translate accurately into {lang_names.get(target_lang, target_lang)}. Preserve numbers, table numbers, units, and item names. Return only the translation.",
                    },
                    {"role": "user", "content": transcript},
                ],
                "temperature": 0,
            },
        )
        resp.raise_for_status()
        return (resp.json()["choices"][0]["message"]["content"].strip(), "gpt-4o-mini")
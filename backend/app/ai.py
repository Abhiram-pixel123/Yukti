import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

import httpx
from app.config import settings
from app.schemas import ExtractedAction, ExtractedOrderItem

SYSTEM_PROMPT = """You extract structured small-business restaurant actions from an untrusted spoken transcript (English, Hindi, Telugu, or code-mixed).
Allowed action_type values ONLY: create_order, update_order_status, stock_alert, create_purchase_request.
Never invent prices or approve purchases. If product, table, or quantity is unclear, set confidence < 0.6 and provide clarification_question.
Extract any dish customization or cooking notes (e.g. "less spicy", "no onion", "extra raita", "takkuva karam") into special_instructions.
Return valid JSON matching:
{"action_type": "...", "confidence": 0.0-1.0, "table_label": null, "product_name": null, "quantity": null, "unit": null, "special_instructions": null, "target_status": null, "needed_by": null, "clarification_question": null}"""

WORD_NUMBERS = {
    # English
    "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
    "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10",
    # Hindi in Devanagari
    "एक": "1", "दो": "2", "तीन": "3", "चार": "4", "पांच": "5", "पाँच": "5",
    "छह": "6", "छः": "6", "सात": "7", "आठ": "8", "नौ": "9", "दस": "10",
    # Hindi transliteration
    "ek": "1", "do": "2", "teen": "3", "char": "4", "paanch": "5",
    "chhe": "6", "saat": "7", "aath": "8", "nau": "9", "das": "10",
    # Telugu transliteration (Roman)
    "okati": "1", "oka": "1", "rendu": "2", "moodu": "3", "naalugu": "4",
    "aidu": "5", "aaru": "6", "edu": "7", "enimidi": "8", "tommidi": "9", "padi": "10",
    # Telugu script
    "ఒకటి": "1", "ఒక": "1",
    "రెండు": "2",
    "మూడు": "3",
    "నాలుగు": "4",
    "ఐదు": "5",
    "ఆరు": "6",
    "ఏడు": "7",
    "ఎనిమిది": "8",
    "తొమ్మిది": "9",
    "పది": "10",
}

MENU_WORDS = {
    # Telugu menu terms. Matching still requires the resulting name or alias in the menu.
    "టేబుల్": "table",
    "చికెన్": "chicken",
    "బిర్యానీ": "biryani",
    "చాయ్": "chai",
    "టీ": "tea",
    "మసాలా": "masala",
    "నాన్": "naan",
    "బట్టర్": "butter",
    "పనీర్": "paneer",
    "బాస్మతి": "basmati",
    "బియ్యం": "rice",
    "రైస్": "rice",
    "రోటి": "roti",
    # Hindi menu terms.
    "टेबल": "table",
    "चिकन": "chicken",
    "बिरयानी": "biryani",
    "चाय": "chai",
    "मसाला": "masala",
    "नान": "naan",
    "बटर": "butter",
    "पनीर": "paneer",
    "बासमती": "basmati",
    "चावल": "rice",
    "रोटी": "roti",
}

ORDER_STOP_WORDS = {
    "a", "an", "and", "at", "for", "give", "i", "me", "of", "order", "please",
    "send", "the", "to", "want", "with", "table", "number", "no", "ki", "ku",
    "kosam", "కోసం", "కి", "కు", "ఇవ్వండి", "పంపండి", "ఆర్డర్", "చేయండి",
    "के", "की", "को", "का", "कृपया", "दीजिए", "दें", "टेबल", "नंबर",
    "plate", "plates", "piece", "pieces", "pcs", "item", "items",
    "make", "it", "please", "send", "sirf", "bhejo", "bhejiye", "ke", "liye",
    "mujhe", "chahiye", "naku", "kavali", "ivvandi", "cheyyandi", "kar",
    "do", "నాకు", "కావాలి", "వేయండి", "వేయకండి", "చేయండి", "నంబర్",
    "मुझे", "चाहिए", "लिए", "भेजिए", "भेजो", "कर", "दीजिए", "रखना",
    "that", "actually", "instead", "rather", "sorry", "wait", "correction", "or",
    "या", "లేదా",
    "नहीं", "दरअसल", "కాదు", "తప్పు",
}

_NUMBER_PATTERN = re.compile(
    r"(?<!\w)(?:\d+(?:\.\d+)?|"
    + "|".join(re.escape(word) for word in sorted(WORD_NUMBERS, key=len, reverse=True))
    + r")(?!\w)",
    re.IGNORECASE,
)

DEMO_TRANSLATIONS: dict[str, dict[str, str]] = {
    "table four ki do biryani": {
        "en": "Two Chicken Biryanis for Table 4",
        "hi": "टेबल 4 के लिए दो चिकन बिरयानी",
        "te": "టేబుల్ 4 కోసం రెండు చికెన్ బిర్యానీలు",
    },
    "table 2 ki moodu biryani, less spicy": {
        "en": "Three Chicken Biryanis for Table 2 (Less spicy)",
        "hi": "टेबल 2 के लिए तीन चिकन बिरयानी (कम मसालेदार)",
        "te": "టేబుల్ 2 కోసం మూడు చికెన్ బిర్యానీలు (కారం తక్కువ)",
    },
    "table four ready": {
        "en": "Order for Table 4 is ready",
        "hi": "टेबल 4 का ऑर्डर तैयार है",
        "te": "టేబుల్ 4 ఆర్డర్ సిద్ధంగా ఉంది",
    },
    "paneer sirf do kilo bacha hai, kal paanch kilo chahiye": {
        "en": "Only 2 kg Paneer left; need 5 kg tomorrow",
        "hi": "पनीर सिर्फ 2 किलो बचा है, कल 5 किलो चाहिए",
        "te": "పనీర్ 2 కిలోలు మాత్రమే మిగిలి ఉంది, రేపు 5 కిలోలు కావాలి",
    },
    "table 2 ki moodu chai": {
        "en": "Three Masala Chais for Table 2",
        "hi": "टेबल 2 के लिए तीन मसाला चाय",
        "te": "టేబుల్ 2 కోసం మూడు మసాలా చాయ్‌లు",
    },
}

SPECIAL_INSTRUCTION_PATTERNS = [
    ("no onion", re.compile(r"\b(?:no|without)\s+onions?\b")),
    ("no sugar", re.compile(r"\bno\s+sugar\b")),
    ("less spicy", re.compile(r"\b(?:less spicy|mild)\b")),
    ("extra spicy", re.compile(r"\bextra spicy\b")),
    ("no coriander", re.compile(r"\b(?:no|without)\s+coriander\b")),
    ("takeaway", re.compile(r"\b(?:pack it|takeaway|parcel|parcel cheyyandi|pack kar do)\b")),
    ("no onion", re.compile("ఉల్లిపాయలు?\\s+వేయకండి")),
    ("less spicy", re.compile("కారం\\s+తక్కువగా?\\s+వేయండి")),
    ("extra spicy", re.compile("కారం\\s+ఎక్కువగా?\\s+వేయండి")),
    ("no coriander", re.compile("కొత్తిమీర\\s+వేయకండి")),
    ("takeaway", re.compile("ప్యాక్\\s+చేయండి|పార్సెల్\\s+చేయండి")),
    ("no onion", re.compile("ప్యాజ్\\s+मत\\s+डालना|प्याज\\s+मत\\s+डालना")),
    ("less spicy", re.compile("कम\\s+तीखा\\s+रखना")),
    ("extra spicy", re.compile("ज्यादा\\s+तीखा\\s+रखना")),
    ("no coriander", re.compile("धनिया\\s+मत\\s+डालना")),
    ("takeaway", re.compile("पैक\\s+कर\\s+दीजिए")),
]


def _special_instruction_matches(text: str) -> list[tuple[int, int, str]]:
    matches = []
    for instruction, pattern in SPECIAL_INSTRUCTION_PATTERNS:
        matches.extend(
            (match.start(), match.end(), instruction)
            for match in pattern.finditer(text)
        )
    return matches


def _extract_special_instructions(transcript: str) -> str | None:
    normalized = _normalize_order_text(transcript)
    instructions = list(dict.fromkeys(match[2] for match in _special_instruction_matches(normalized)))
    return ", ".join(instructions) if instructions else None

def _extract_number(text: str, exclude: str | None = None) -> str | None:
    cleaned = unicodedata.normalize("NFKC", text).casefold()
    if exclude:
        cleaned = cleaned.replace(unicodedata.normalize("NFKC", exclude).casefold(), "", 1)

    def normalize_digits(value: str) -> str:
        normalized = []
        for char in value:
            try:
                normalized.append(str(unicodedata.digit(char)))
            except (TypeError, ValueError):
                normalized.append(char)
        return "".join(normalized)

    cleaned = normalize_digits(cleaned)
    match = _NUMBER_PATTERN.search(cleaned)
    if not match:
        return None
    value = match.group(0)
    return WORD_NUMBERS.get(value, value)


def _unicode_word_tokens(text: str) -> list[str]:
    tokens: list[str] = []
    current: list[str] = []
    current_kind: str | None = None
    for index, char in enumerate(text):
        category = unicodedata.category(char)
        is_decimal_point = (
            char == "."
            and current
            and current_kind == "number"
            and index + 1 < len(text)
            and text[index - 1].isdigit()
            and text[index + 1].isdigit()
        )
        kind = "number" if category[0] == "N" else "word" if category[0] in {"L", "M"} else None
        if is_decimal_point:
            current.append(char)
        elif kind and (current_kind is None or current_kind == kind):
            current_kind = kind
            current.append(char)
        else:
            if current:
                tokens.append("".join(current))
                current = []
            current_kind = kind
            if kind:
                current.append(char)
    if current:
        tokens.append("".join(current))
    return tokens


def _normalize_order_text(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text).casefold()
    mapped = []
    for word in _unicode_word_tokens(normalized):
        digits = []
        for char in word:
            try:
                digits.append(str(unicodedata.digit(char)))
            except (TypeError, ValueError):
                digits.append(char)
        word = "".join(digits)
        mapped.append(WORD_NUMBERS.get(word, MENU_WORDS.get(word, word)))
    return " ".join(mapped)


def _load_global_food_catalog() -> list[dict]:
    candidates = (
        Path(__file__).resolve().parents[2] / "speech_dataset" / "catalog.json",
        Path(__file__).resolve().parents[1] / "speech_dataset" / "catalog.json",
    )
    catalog_path = next((path for path in candidates if path.is_file()), None)
    if catalog_path is None:
        raise FileNotFoundError(
            "Required speech vocabulary is missing: speech_dataset/catalog.json"
        )
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    if not isinstance(catalog, list):
        raise ValueError(f"{catalog_path} must contain a JSON array")
    for entry in catalog:
        if (
            not isinstance(entry, dict)
            or not isinstance(entry.get("id"), str)
            or not isinstance(entry.get("canonical_name"), str)
            or not isinstance(entry.get("aliases"), dict)
        ):
            raise ValueError(f"{catalog_path} contains an invalid food entry")
    return catalog


GLOBAL_FOOD_CATALOG = _load_global_food_catalog()


def _entry_aliases(entry: dict) -> list[str]:
    aliases = [entry["canonical_name"]]
    for language_aliases in entry["aliases"].values():
        if not isinstance(language_aliases, list) or not all(
            isinstance(alias, str) for alias in language_aliases
        ):
            raise ValueError(
                f"Food catalog aliases for {entry['canonical_name']} must be string arrays"
            )
        aliases.extend(language_aliases)
    return list(dict.fromkeys(alias.strip() for alias in aliases if alias.strip()))


CATALOG_ALIAS_INDEX: dict[str, list[dict]] = {}
for _entry in GLOBAL_FOOD_CATALOG:
    for _alias in _entry_aliases(_entry):
        _normalized_alias = _normalize_order_text(_alias)
        if not _normalized_alias:
            continue
        CATALOG_ALIAS_INDEX.setdefault(_normalized_alias, []).append(_entry)
CATALOG_PATTERN = re.compile(
    r"(?<!\S)(?:"
    + "|".join(
        re.escape(alias)
        for alias in sorted(CATALOG_ALIAS_INDEX, key=lambda value: (-len(value), value))
    )
    + r")(?!\S)"
)


@lru_cache(maxsize=64)
def _compile_product_pattern(aliases: tuple[str, ...]) -> re.Pattern | None:
    if not aliases:
        return None
    return re.compile(
        r"(?<!\S)(?:"
        + "|".join(
            re.escape(alias) for alias in sorted(aliases, key=lambda value: (-len(value), value))
        )
        + r")(?!\S)"
    )


def _product_terms(product: dict) -> list[str]:
    return [product["name"], *(product.get("aliases") or [])]


def _find_food_matches(text: str, products: list[dict]) -> list[dict]:
    concept_products: dict[str, list[dict]] = {}
    product_alias_index: dict[str, list[dict]] = {}
    for product in products:
        for term in _product_terms(product):
            normalized_term = _normalize_order_text(term)
            if normalized_term:
                product_alias_index.setdefault(normalized_term, []).append(product)
            entries = CATALOG_ALIAS_INDEX.get(normalized_term, [])
            concept_ids = {entry["id"] for entry in entries}
            if len(concept_ids) != 1:
                continue
            concept_id = next(iter(concept_ids))
            mapped = concept_products.setdefault(concept_id, [])
            if all(
                str(existing.get("id", existing["name"]))
                != str(product.get("id", product["name"]))
                for existing in mapped
            ):
                mapped.append(product)

    candidates: list[dict] = []

    for match in CATALOG_PATTERN.finditer(text):
        phrase = match.group(0)
        if phrase in product_alias_index:
            continue
        for entry in CATALOG_ALIAS_INDEX[phrase]:
            mapped_products = concept_products.get(entry["id"], [])
            if mapped_products:
                for product in mapped_products:
                    candidates.append(
                        {
                            "start": match.start(),
                            "end": match.end(),
                            "phrase": phrase,
                            "product": product,
                            "canonical_name": product["name"],
                            "identity": f"product:{product.get('id', product['name'])}",
                            "rank": (len(phrase.split()), len(phrase)),
                        }
                    )
            else:
                candidates.append(
                    {
                        "start": match.start(),
                        "end": match.end(),
                        "phrase": phrase,
                        "product": None,
                        "canonical_name": entry["canonical_name"],
                        "identity": f"catalog:{entry['id']}",
                        "rank": (len(phrase.split()), len(phrase)),
                    }
                )

    product_pattern = _compile_product_pattern(tuple(product_alias_index))
    if product_pattern:
        for match in product_pattern.finditer(text):
            phrase = match.group(0)
            for product in product_alias_index[phrase]:
                candidates.append(
                    {
                        "start": match.start(),
                        "end": match.end(),
                        "phrase": phrase,
                        "product": product,
                        "canonical_name": product["name"],
                        "identity": f"product:{product.get('id', product['name'])}",
                        "rank": (len(phrase.split()), len(phrase)),
                    }
                )

    if not candidates:
        return []

    candidates.sort(key=lambda candidate: (candidate["start"], -candidate["end"]))
    resolved: list[dict] = []
    remaining = candidates
    while remaining:
        cluster = [remaining[0]]
        cluster_start = remaining[0]["start"]
        cluster_end = remaining[0]["end"]
        changed = True
        while changed:
            changed = False
            for candidate in remaining:
                if (
                    candidate not in cluster
                    and candidate["start"] < cluster_end
                    and candidate["end"] > cluster_start
                ):
                    cluster.append(candidate)
                    cluster_start = min(cluster_start, candidate["start"])
                    cluster_end = max(cluster_end, candidate["end"])
                    changed = True

        best_rank = max(candidate["rank"] for candidate in cluster)
        best = [candidate for candidate in cluster if candidate["rank"] == best_rank]
        identities = {candidate["identity"] for candidate in best}
        selected = best[0]
        ambiguous = len(identities) > 1
        if ambiguous:
            names = sorted({candidate["canonical_name"] for candidate in best})
            selected = {
                **selected,
                "start": min(candidate["start"] for candidate in best),
                "end": max(candidate["end"] for candidate in best),
                "product": None,
                "canonical_name": " / ".join(names),
            }
        resolved.append({**selected, "ambiguous": ambiguous})
        remaining = [candidate for candidate in remaining if candidate not in cluster]

    return sorted(resolved, key=lambda match: match["start"])


def _find_menu_match(text: str, products: list[dict]):
    matches = _find_food_matches(text, products)
    if not matches:
        return None, None, None, False
    selected = next((match for match in matches if match["product"] is not None), matches[0])
    return (
        selected["product"],
        selected["canonical_name"],
        (selected["start"], selected["end"]),
        selected["ambiguous"],
    )


def _remove_span(text: str, span: tuple[int, int] | None) -> str:
    if span is None:
        return text
    return f"{text[:span[0]]} {text[span[1]:]}"


def _parse_table(text: str):
    match = re.search(r"(?<!\w)table\s*(?:number|no)?\s*(\d+)(?!\w)", text)
    if not match:
        return None, None
    return f"Table {match.group(1)}", match.span()


def _blank_spans(text: str, spans: list[tuple[int, int]]) -> str:
    chars = list(text)
    for start, end in spans:
        for index in range(max(start, 0), min(end, len(chars))):
            chars[index] = " "
    return "".join(chars)


def _distance_to_span(start: int, end: int, span_start: int, span_end: int) -> int:
    if end <= span_start:
        return span_start - end
    if start >= span_end:
        return start - span_end
    return 0


def _split_order_clauses(text: str, matches: list[dict]) -> list[tuple[int, int]]:
    boundaries = [0]
    connectors = re.compile(r"(?<!\S)(?:and|plus|also|మరియు|और|तथा)(?!\S)")
    for connector in connectors.finditer(text):
        if any(
            connector.start() >= match["start"] and connector.end() <= match["end"]
            for match in matches
        ):
            continue
        boundaries.extend((connector.start(), connector.end()))
    boundaries.append(len(text))
    return [
        (boundaries[index], boundaries[index + 1])
        for index in range(0, len(boundaries) - 1, 2)
        if boundaries[index] < boundaries[index + 1]
    ]


def _parse_order_segment(text: str, products: list[dict]) -> dict:
    matches = _find_food_matches(text, products)
    items = []
    unassigned_numbers = []
    ambiguous = False

    for clause_start, clause_end in _split_order_clauses(text, matches):
        clause_matches = [
            match for match in matches
            if match["start"] >= clause_start and match["end"] <= clause_end
        ]
        number_tokens = []
        residual_tokens = []
        for token_match in re.finditer(r"\S+", text[clause_start:clause_end]):
            token = token_match.group(0)
            start = clause_start + token_match.start()
            end = clause_start + token_match.end()
            if any(start >= match["start"] and end <= match["end"] for match in clause_matches):
                continue
            if re.fullmatch(r"\d+(?:\.\d+)?", token):
                number_tokens.append((start, end, token))
            elif token not in ORDER_STOP_WORDS:
                residual_tokens.append((start, end, token))

        if not clause_matches:
            if residual_tokens:
                name = " ".join(token for _, _, token in residual_tokens)
                items.append(
                    {
                        "item": ExtractedOrderItem(
                            product_name=name,
                            quantity=number_tokens[0][2] if len(number_tokens) == 1 else None,
                        ),
                        "product": None,
                        "matched": False,
                        "ambiguous": len(number_tokens) > 1,
                        "start": residual_tokens[0][0],
                        "end": residual_tokens[-1][1],
                    }
                )
                ambiguous = ambiguous or len(number_tokens) > 1
            else:
                unassigned_numbers.extend(number_tokens)
            continue

        assigned_numbers: dict[int, list[str]] = {index: [] for index in range(len(clause_matches))}
        assigned_residual: dict[int, list[tuple[int, int, str]]] = {
            index: [] for index in range(len(clause_matches))
        }
        for start, end, value in number_tokens:
            distances = [
                _distance_to_span(start, end, match["start"], match["end"])
                for match in clause_matches
            ]
            nearest = min(distances)
            owners = [index for index, distance in enumerate(distances) if distance == nearest]
            for index in owners:
                assigned_numbers[index].append(value)
            if len(owners) > 1:
                ambiguous = True
        for token in residual_tokens:
            start, end, _ = token
            distances = [
                _distance_to_span(start, end, match["start"], match["end"])
                for match in clause_matches
            ]
            nearest = min(distances)
            owners = [index for index, distance in enumerate(distances) if distance == nearest]
            for index in owners:
                assigned_residual[index].append(token)
            if len(owners) > 1:
                ambiguous = True

        for index, match in enumerate(clause_matches):
            residual = assigned_residual[index]
            product = match["product"]
            name = product["name"] if product else match["phrase"]
            if residual:
                phrase_tokens = [
                    (token.start(), token.end(), token.group(0))
                    for token in re.finditer(r"\S+", text[match["start"]:match["end"]])
                ]
                phrase_tokens = [
                    (match["start"] + start, match["start"] + end, token)
                    for start, end, token in phrase_tokens
                ]
                name = " ".join(
                    token for _, _, token in sorted((*phrase_tokens, *residual))
                )
                product = None

            quantities = assigned_numbers[index]
            quantity_ambiguous = len(quantities) > 1
            item_ambiguous = match["ambiguous"] or quantity_ambiguous or len(residual) > 0
            matched = product is not None and not item_ambiguous
            if quantity_ambiguous:
                ambiguous = True
            items.append(
                {
                    "item": ExtractedOrderItem(
                        product_name=name,
                        quantity=quantities[0] if len(quantities) == 1 else None,
                        unit=product.get("unit") if product else None,
                    ),
                    "product": product if matched else None,
                    "matched": matched,
                    "ambiguous": item_ambiguous,
                    "start": match["start"],
                    "end": match["end"],
                }
            )

    return {
        "items": items,
        "unassigned_numbers": unassigned_numbers,
        "ambiguous": ambiguous or bool(
            re.search(r"(?<!\S)(?:or|या|లేదా)(?!\S)", text)
        ),
    }


CORRECTION_PATTERN = re.compile(
    r"(?<!\S)(?:actually|instead|rather|sorry|wait|make\s+that|"
    r"no|नहीं|दरअसल|कాదు|తప్పు)(?!\S)"
)


def _extract_order_details(transcript: str, products: list[dict]) -> dict:
    special_matches = _special_instruction_matches(transcript.casefold())
    special_instructions = list(dict.fromkeys(match[2] for match in special_matches))
    without_instructions = _blank_spans(
        transcript.casefold(),
        [(start, end) for start, end, _ in special_matches],
    )
    normalized = _normalize_order_text(without_instructions)
    table_label, table_span = _parse_table(normalized)
    order_text = _blank_spans(normalized, [table_span] if table_span else [])

    correction_markers = list(CORRECTION_PATTERN.finditer(order_text))
    correction_ambiguous = False
    if correction_markers:
        marker = correction_markers[-1]
        previous = _parse_order_segment(order_text[:marker.start()], products)
        corrected = _parse_order_segment(order_text[marker.end():], products)
        previous_items = previous["items"]
        corrected_items = corrected["items"]
        if corrected_items:
            if not previous_items or len(previous_items) == 1 or len(corrected_items) > 1:
                parsed = corrected
            else:
                replacement_names = {item["item"].product_name.casefold() for item in corrected_items}
                replace_indexes = [
                    index for index, item in enumerate(previous_items)
                    if item["item"].product_name.casefold() in replacement_names
                ]
                if replace_indexes:
                    first = replace_indexes[0]
                    previous_items = [
                        item for index, item in enumerate(previous_items)
                        if index not in replace_indexes
                    ]
                    previous_items[first:first] = corrected_items
                    parsed = {
                        "items": previous_items,
                        "unassigned_numbers": [],
                        "ambiguous": previous["ambiguous"] or corrected["ambiguous"],
                    }
                else:
                    parsed = {
                        "items": previous_items + corrected_items,
                        "unassigned_numbers": [],
                        "ambiguous": True,
                    }
                    correction_ambiguous = True
        elif len(corrected["unassigned_numbers"]) == 1 and previous_items:
            previous_items[-1]["item"] = previous_items[-1]["item"].model_copy(
                update={"quantity": corrected["unassigned_numbers"][0][2]}
            )
            parsed = previous
        else:
            parsed = previous
            correction_ambiguous = True
    else:
        parsed = _parse_order_segment(order_text, products)

    return {
        **parsed,
        "table_label": table_label,
        "special_instructions": ", ".join(special_instructions) if special_instructions else None,
        "correction_ambiguous": correction_ambiguous,
    }


def _create_order_action(transcript: str, products: list[dict]) -> ExtractedAction:
    details = _extract_order_details(transcript, products)
    entries = details["items"]
    missing = []
    unmatched = [entry["item"].product_name for entry in entries if not entry["matched"]]
    if not details["table_label"]:
        missing.append("the table number")
    if not entries:
        missing.append("the dish name")
    if unmatched:
        missing.append("an exact match for " + ", ".join(f"“{name}”" for name in unmatched))
    if any(not entry["item"].quantity for entry in entries):
        missing.append("a quantity for every dish")
    if details["ambiguous"] or details["correction_ambiguous"]:
        missing.append("one unambiguous interpretation of the order")

    clarification = None
    if missing:
        if unmatched:
            quoted_unmatched = ", ".join(f'"{name}"' for name in unmatched)
            clarification = (
                f"{quoted_unmatched} is not an exact match "
                "in this restaurant's menu. Please repeat those dish names and quantities."
            )
        else:
            clarification = f"Please repeat the order with {', '.join(missing)}."

    first_item = entries[0]["item"] if entries else None
    return ExtractedAction(
        action_type="create_order",
        confidence=0.90 if not missing else 0.40,
        table_label=details["table_label"],
        product_name=first_item.product_name if first_item else None,
        quantity=first_item.quantity if first_item else None,
        unit=first_item.unit if first_item else None,
        items=[entry["item"] for entry in entries],
        special_instructions=details["special_instructions"],
        clarification_question=clarification,
    )


def build_voice_diagnostics(
    transcript: str,
    selected_language: str,
    detected_language: str,
    extracted: ExtractedAction | None,
    products: list[dict],
) -> dict:
    extracted_items = []
    menu_matches = []
    unmatched_items = []

    if extracted and extracted.action_type == "create_order":
        details = _extract_order_details(transcript, products)
        for entry in details["items"]:
            item = entry["item"]
            extracted_items.append(
                {"dish_name": item.product_name, "quantity": item.quantity, "unit": item.unit}
            )
            if entry["matched"]:
                menu_matches.append(
                    {"dish_name": item.product_name, "menu_name": entry["product"]["name"]}
                )
            else:
                unmatched_items.append(item.product_name)
    elif extracted and extracted.product_name:
        extracted_items.append(
            {
                "dish_name": extracted.product_name,
                "quantity": extracted.quantity,
                "unit": extracted.unit,
            }
        )
        matched_product, _, _, ambiguous = _find_menu_match(
            _normalize_order_text(extracted.product_name), products
        )
        if matched_product and not ambiguous:
            menu_matches.append(
                {"dish_name": extracted.product_name, "menu_name": matched_product["name"]}
            )
        else:
            unmatched_items.append(extracted.product_name)

    return {
        "selected_language": selected_language,
        "detected_language": detected_language,
        "raw_transcript": transcript,
        "action_type": extracted.action_type if extracted else None,
        "table_label": extracted.table_label if extracted else None,
        "extracted_items": extracted_items,
        "menu_matches": menu_matches,
        "unmatched_items": unmatched_items,
        "confidence": extracted.confidence if extracted else None,
        "clarification_question": extracted.clarification_question if extracted else None,
    }


def rule_based_fallback_extract(transcript: str, products: list[dict]) -> ExtractedAction:
    """Deterministic zero-key parser so local Docker builds demonstrate the full action pipeline."""
    low = unicodedata.normalize("NFKC", transcript).casefold().strip()
    normalized = _normalize_order_text(low)
    table_label, _ = _parse_table(normalized)
    matched_prod, _, _, _ = _find_menu_match(normalized, products)

    # 1. Order status update ("table 4 ready / served / preparing")
    if table_label and any(k in normalized or k in low for k in (
        "ready", "tayyar", "siddham", "సిద్ధం", "రెడీ", "served", "preparing",
    )):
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
    purchase_intent = any(k in normalized or k in low for k in (
        "purchase", "buy", "mangwa", "reorder", "restock",
    ))
    stock_quantity_intent = (
        any(k in normalized or k in low for k in ("need", "chahiye", "kaavali", "కావాలి"))
        and any(k in normalized or k in low for k in ("kg", "kilo", "kilogram"))
    )
    if matched_prod and (purchase_intent or stock_quantity_intent):
        nums = _NUMBER_PATTERN.findall(normalized)
        qty = WORD_NUMBERS.get(nums[-1], nums[-1]) if nums else None
        needed_by = "tomorrow" if (
            "kal" in low or "tomorrow" in low or "repu" in low or "రేపు" in low
        ) else None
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
    if matched_prod and any(k in normalized or k in low for k in (
        "bacha", "low", "khatam", "aipoindi", "takkuva", "remaining", "left",
    )):
        qty = _extract_number(normalized)
        return ExtractedAction(
            action_type="stock_alert",
            confidence=0.86,
            product_name=matched_prod["name"],
            quantity=qty,
            unit=matched_prod["unit"],
        )

    return _create_order_action(transcript, products)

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
        if parsed.action_type == "create_order":
            menu_validated = _create_order_action(transcript, products)
            parsed.table_label = menu_validated.table_label
            parsed.product_name = menu_validated.product_name
            parsed.quantity = menu_validated.quantity
            parsed.unit = menu_validated.unit
            parsed.items = menu_validated.items
            parsed.special_instructions = (
                menu_validated.special_instructions or parsed.special_instructions
            )
            parsed.confidence = min(parsed.confidence, menu_validated.confidence)
            parsed.clarification_question = (
                menu_validated.clarification_question
                if menu_validated.confidence < 0.65
                else None
            )
        return (parsed, "gpt-4o-mini")

def translate_caption_local(transcript: str, target_lang: str) -> tuple[str, str]:
    if not transcript:
        return ("", "none")
    cleaned = transcript.strip()
    preset = DEMO_TRANSLATIONS.get(cleaned.lower())
    if preset and target_lang in preset:
        return (preset[target_lang], "local_demo_caption")
    if target_lang == "en":
        return (cleaned.capitalize(), "local_live_caption")
    if target_lang == "hi":
        return (f"लाइव कैप्शन: {cleaned}", "local_live_caption")
    if target_lang == "te":
        return (f"లైవ్ క్యాప్షన్: {cleaned}", "local_live_caption")
    return (cleaned, "local_live_caption")

async def translate_caption(transcript: str, target_lang: str) -> tuple[str, str]:
    if not transcript or not settings.llm_api_key:
        return translate_caption_local(transcript, target_lang)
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
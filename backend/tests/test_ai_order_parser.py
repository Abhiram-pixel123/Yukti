import asyncio
import json
from pathlib import Path

import httpx
import pytest

from app.ai import (
    GLOBAL_FOOD_CATALOG,
    build_voice_diagnostics,
    extract_action_from_transcript,
    rule_based_fallback_extract,
)
from app.config import settings


MENU = [
    {"id": "1", "name": "Chicken Biryani", "aliases": ["biryani", "dum biryani"], "unit": "plate"},
    {"id": "2", "name": "Masala Chai", "aliases": ["chai", "tea"], "unit": "cup"},
    {"id": "3", "name": "Chicken 65", "aliases": ["chicken 65"], "unit": "plate"},
]


@pytest.mark.parametrize(
    ("transcript", "product", "quantity"),
    [
        ("Table 4 two Chicken Biryani", "Chicken Biryani", "2"),
        ("टेबल चार दो चिकन बिरयानी", "Chicken Biryani", "2"),
        ("టేబుల్ నాలుగు రెండు చికెన్ బిర్యానీ", "Chicken Biryani", "2"),
        ("టేబుల్ 4 రెండు చాయ్", "Masala Chai", "2"),
        ("Table 4 two Chicken 65", "Chicken 65", "2"),
    ],
)
def test_order_parser_matches_menu_and_separates_quantity(transcript, product, quantity):
    extracted = rule_based_fallback_extract(transcript, MENU)

    assert extracted.action_type == "create_order"
    assert extracted.confidence >= 0.65
    assert extracted.table_label == "Table 4"
    assert extracted.product_name == product
    assert extracted.quantity == quantity


def test_unknown_dish_is_preserved_and_held_for_clarification():
    extracted = rule_based_fallback_extract("Table 4 two mutton dum biryani", MENU)

    assert extracted.confidence < 0.65
    assert extracted.product_name == "mutton dum biryani"
    assert extracted.quantity == "2"
    assert "not an exact match" in extracted.clarification_question


def test_order_without_explicit_quantity_is_not_defaulted_to_one():
    extracted = rule_based_fallback_extract("Table 4 Chicken Biryani", MENU)

    assert extracted.confidence < 0.65
    assert extracted.product_name == "Chicken Biryani"
    assert extracted.quantity is None
    assert "quantity" in extracted.clarification_question


def test_dataset_utterances_regress_all_supported_languages():
    dataset_candidates = (
        Path(__file__).resolve().parents[2] / "speech_dataset",
        Path(__file__).resolve().parents[1] / "speech_dataset",
    )
    dataset_dir = next(path for path in dataset_candidates if path.is_dir())
    products = [
        {
            "id": entry["id"],
            "name": entry["canonical_name"],
            "aliases": [
                alias for language_aliases in entry["aliases"].values()
                for alias in language_aliases
            ],
            "unit": "portion",
        }
        for entry in GLOBAL_FOOD_CATALOG
    ]
    instruction_names = {
        "no onion": "no_onion",
        "less spicy": "less_spicy",
        "extra spicy": "extra_spicy",
        "no coriander": "no_coriander",
        "takeaway": "takeaway",
    }

    with (dataset_dir / "order_utterances.jsonl").open(encoding="utf-8") as utterances:
        examples = [json.loads(line) for line in utterances]

    selected = set()
    coverage_groups = (
        lambda example: ("dish", example["language"], example["items"][0]["canonical_name"]),
        lambda example: ("quantity", example["language"], example["items"][0]["quantity"]),
        lambda example: ("table", example["language"], example["table_number"]),
        lambda example: ("instructions", example["language"], tuple(example["special_instructions"])),
        lambda example: ("mode", example["language"], example["language_mode"]),
    )
    for group in coverage_groups:
        first_by_key = {}
        for index, example in enumerate(examples):
            first_by_key.setdefault(group(example), index)
        selected.update(first_by_key.values())

    for index in sorted(selected):
        example = examples[index]
        action = rule_based_fallback_extract(example["utterance"], products)

        assert action.action_type == "create_order", example["id"]
        assert action.table_label == (
            f"Table {example['table_number']}" if example["table_number"] else None
        ), example["id"]
        assert len(action.items) == len(example["items"]), example["id"]
        assert [
            (item.product_name, item.quantity) for item in action.items
        ] == [
            (item["canonical_name"], str(item["quantity"]))
            for item in example["items"]
        ], example["id"]
        assert {
            instruction_names[value]
            for value in (action.special_instructions or "").split(", ")
            if value
        } == set(example["special_instructions"]), example["id"]


def test_voice_diagnostics_keep_original_language_and_report_menu_match():
    transcript = "టేబుల్ 4 రెండు చికెన్ బిర్యానీ"
    extracted = rule_based_fallback_extract(transcript, MENU)

    diagnostics = build_voice_diagnostics(transcript, "te", "te", extracted, MENU)

    assert diagnostics["selected_language"] == "te"
    assert diagnostics["raw_transcript"] == transcript
    assert diagnostics["extracted_items"] == [
        {"dish_name": "Chicken Biryani", "quantity": "2", "unit": "plate"}
    ]
    assert diagnostics["menu_matches"] == [
        {"dish_name": "Chicken Biryani", "menu_name": "Chicken Biryani"}
    ]
    assert diagnostics["unmatched_items"] == []


def test_voice_diagnostics_report_unknown_item_as_unmatched():
    transcript = "Table 4 two mutton dum biryani"
    extracted = rule_based_fallback_extract(transcript, MENU)

    diagnostics = build_voice_diagnostics(transcript, "en", "en", extracted, MENU)

    assert diagnostics["menu_matches"] == []
    assert diagnostics["unmatched_items"] == ["mutton dum biryani"]


def test_multiple_items_and_corrections_preserve_individual_quantities():
    extracted = rule_based_fallback_extract(
        "Table 4 one idli and two vada, make that three vada",
        [
            {"id": "1", "name": "Idli", "aliases": ["idli"], "unit": "plate"},
            {"id": "2", "name": "Medu Vada", "aliases": ["vada"], "unit": "plate"},
        ],
    )

    assert extracted.confidence >= 0.65
    assert [
        (item.product_name, item.quantity) for item in extracted.items
    ] == [("Idli", "1"), ("Medu Vada", "3")]


def test_quantity_only_correction_updates_the_last_item():
    extracted = rule_based_fallback_extract(
        "Table 4 one idli and two vada, actually three",
        [
            {"id": "1", "name": "Idli", "aliases": ["idli"], "unit": "plate"},
            {"id": "2", "name": "Medu Vada", "aliases": ["vada"], "unit": "plate"},
        ],
    )

    assert [(item.product_name, item.quantity) for item in extracted.items] == [
        ("Idli", "1"),
        ("Medu Vada", "3"),
    ]


def test_alternative_dishes_are_held_for_clarification():
    extracted = rule_based_fallback_extract(
        "Table 4 two idli or vada",
        [
            {"id": "1", "name": "Idli", "aliases": ["idli"], "unit": "plate"},
            {"id": "2", "name": "Medu Vada", "aliases": ["vada"], "unit": "plate"},
        ],
    )

    assert extracted.confidence < 0.65
    assert [item.product_name for item in extracted.items] == ["Idli", "Medu Vada"]
    assert extracted.clarification_question


def test_unavailable_catalog_dish_does_not_match_generic_menu_alias():
    extracted = rule_based_fallback_extract(
        "Table 4 two Mutton Biryani",
        [
            {
                "id": "1",
                "name": "Chicken Biryani",
                "aliases": ["biryani"],
                "unit": "plate",
            }
        ],
    )

    assert extracted.confidence < 0.65
    assert extracted.items[0].product_name == "mutton biryani"
    assert extracted.items[0].quantity == "2"
    assert "not an exact match" in extracted.clarification_question


def test_takeaway_phrase_does_not_become_a_quantity():
    extracted = rule_based_fallback_extract(
        "Table 4 one idli pack kar do",
        [{"id": "1", "name": "Idli", "aliases": ["idli"], "unit": "plate"}],
    )

    assert extracted.quantity == "1"
    assert extracted.special_instructions == "takeaway"


def test_llm_cannot_override_unknown_menu_item_or_invent_quantity(monkeypatch):
    monkeypatch.setattr(settings, "llm_api_key", "test-key")

    class FakeResponse:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return {
                "choices": [{
                    "message": {
                        "content": (
                            '{"action_type":"create_order","confidence":0.99,'
                            '"table_label":"Table 4","product_name":"Chicken Biryani",'
                            '"quantity":"1","unit":"plate"}'
                        )
                    }
                }]
            }

    async def fake_post(self, *args, **kwargs):
        return FakeResponse()

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    extracted, _ = asyncio.run(
        extract_action_from_transcript("Table 4 two mutton biryani", MENU)
    )

    assert extracted.confidence < 0.65
    assert extracted.product_name == "mutton biryani"
    assert extracted.quantity == "2"

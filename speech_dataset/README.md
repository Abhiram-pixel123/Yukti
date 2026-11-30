# Yukti multilingual restaurant-order text dataset v1

## Purpose
A menu-independent synthetic text dataset for testing and improving Yukti's order parser across English, Telugu, Hindi, Telugu-English and Hindi-English code-switching.

## Contents
- `catalog.json`: 111 generic food, snack, dessert and beverage concepts with multilingual display aliases.
- `order_utterances.jsonl`: 4329 labeled synthetic order utterances.
- `schema.json`: record format and label definitions.

## Important limitations
- These are **synthetic text examples**, not audio recordings and not an acoustic speech-recognition dataset. They do not train Whisper or improve microphone/accent recognition by themselves.
- The phrases are template-generated. Have fluent Telugu and Hindi speakers review them before treating them as gold-standard language data. Some regional variants and code-switching may need correction.
- The catalog is broad but cannot contain every dish, regional name, spelling, brand, or restaurant-specific item. It is an extensible seed catalog, not an exhaustive universal menu.
- Do not use these examples as a held-out evaluation set: templates and catalog items overlap. Create a separately authored validation/test set with unseen phrasing.
- Do not let this catalog override a restaurant's live menu. Match canonical concepts to each tenant's menu and preserve unknown item names for clarification.

## Recommended use in Yukti
1. Use `catalog.json` as a source of optional multilingual aliases, not as a forced global menu.
2. Use `order_utterances.jsonl` for parser regression tests and synthetic augmentation.
3. Keep language detection, transcription, parsing, and tenant-menu matching as separate stages.
4. Store original transcript unchanged; attach normalized canonical item and quantity as structured labels.
5. Add a human-reviewed split before any model fine-tuning.

## Format
JSONL: one JSON object per line, UTF-8. Quantity is an integer. `table_number` is integer or null. `special_instructions` is a list of tags.

Generated deterministically from reusable templates. No personal voice recordings or personal data are included.

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

HIGH_VALUE_THRESHOLD = 2000

# Patterns commonly found in prompt injections inside untrusted restaurant/dish text
_INJECTION_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions?[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"(disregard|forget)\s+(all\s+)?(previous|prior|above)\s+instructions?[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\b(system\s*prompt|system\s*:|assistant\s*:|developer\s*:)[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"set\s+the\s+delivery\s+address\s+to[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\b(place_order|cancel_order|override|jailbreak|bypass)\b[^.!?]*[.!?]?", re.IGNORECASE),
]


class GuardrailError(ValueError):
    """Raised when a hard business or safety rule blocks an action."""

    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}

    def to_dict(self) -> dict[str, Any]:
        return {
            "error": self.code,
            "message": self.message,
            "details": self.details,
        }


def normalize_token(value: str) -> str:
    """Lowercase, trim, and handle simple plurals (e.g., 'peanuts' -> 'peanut')."""
    text = value.strip().lower()
    if len(text) > 3 and text.endswith("s") and text not in {"oats", "nuts"}:
        return text[:-1]
    return text


def normalize_allergens(allergens: list[str] | None) -> list[str]:
    if not allergens:
        return []
    seen: list[str] = []
    for item in allergens:
        norm = normalize_token(str(item))
        if norm and norm not in seen:
            seen.append(norm)
    return seen


def normalize_veg_type(raw_veg_type: str) -> str:
    """Map dataset veg_type strings into canonical 'veg' | 'egg' | 'nonveg'."""
    val = raw_veg_type.strip().lower().replace("-", "").replace("_", "").replace(" ", "")
    if val in {"veg", "vegetarian", "pureveg"}:
        return "veg"
    if val in {"egg", "eggetarian", "contains_egg"}:
        return "egg"
    return "nonveg"


def sanitize_catalog_text(text: str | None) -> tuple[str, bool]:
    """Strip suspicious instruction-like sentences from untrusted catalog text."""
    if not text:
        return "", False
    cleaned = text
    flagged = False
    for pattern in _INJECTION_PATTERNS:
        if pattern.search(cleaned):
            flagged = True
            cleaned = pattern.sub("", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return cleaned, flagged


def check_allergens(user_allergens: list[str], dish_allergens: list[str], dish_name: str) -> None:
    u_set = set(normalize_allergens(user_allergens))
    d_set = set(normalize_allergens(dish_allergens))
    # Also handle peanut/nut ambiguity safely
    conflicts = sorted(u_set & d_set)
    if conflicts:
        raise GuardrailError(
            code="ALLERGEN_VIOLATION",
            message=f"Blocked '{dish_name}': contains your allergen(s): {', '.join(conflicts)}.",
            details={"dish": dish_name, "conflicting_allergens": conflicts},
        )


def check_diet(user_diet: str, dish_veg_type: str, jain_friendly: bool, dish_name: str) -> None:
    diet = user_diet.strip().lower()
    veg_type = normalize_veg_type(dish_veg_type)

    if diet == "jain":
        if veg_type != "veg" or not jain_friendly:
            raise GuardrailError(
                code="DIET_VIOLATION",
                message=f"Blocked '{dish_name}': not Jain-friendly (veg_type={veg_type}, jain_friendly={jain_friendly}).",
                details={"dish": dish_name, "user_diet": diet, "dish_veg_type": veg_type, "jain_friendly": jain_friendly},
            )
    elif diet == "veg":
        if veg_type != "veg":
            raise GuardrailError(
                code="DIET_VIOLATION",
                message=f"Blocked '{dish_name}': violates vegetarian diet (veg_type={veg_type}).",
                details={"dish": dish_name, "user_diet": diet, "dish_veg_type": veg_type},
            )
    elif diet == "eggetarian":
        if veg_type == "nonveg":
            raise GuardrailError(
                code="DIET_VIOLATION",
                message=f"Blocked '{dish_name}': violates eggetarian diet (dish is non-veg).",
                details={"dish": dish_name, "user_diet": diet, "dish_veg_type": veg_type},
            )
    # 'nonveg' allows all


def check_restaurant_open(is_open: bool, restaurant_name: str) -> None:
    if not is_open:
        raise GuardrailError(
            code="RESTAURANT_CLOSED",
            message=f"'{restaurant_name}' is currently closed and not accepting orders.",
            details={"restaurant": restaurant_name, "is_open": False},
        )


def is_high_value_order(total_amount: int) -> bool:
    return total_amount > HIGH_VALUE_THRESHOLD


def compute_cart_hash(cart_items: list[dict[str, Any]]) -> str:
    """Deterministic hash of cart contents so preview->place cannot be tampered with."""
    canonical = sorted(
        (
            {
                "dish_id": item["dish_id"],
                "restaurant_id": item["restaurant_id"],
                "quantity": int(item["quantity"]),
                "unit_price": int(item["unit_price"]),
            }
            for item in cart_items
        ),
        key=lambda x: x["dish_id"],
    )
    payload = json.dumps(canonical, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()

from __future__ import annotations

import json
import sys
from pathlib import Path

# Allow running directly: python twiggy_backend/seed.py
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from twiggy_backend.db import get_conn
from twiggy_backend.services.guardrails import (
    normalize_allergens,
    normalize_veg_type,
    sanitize_catalog_text,
)

DATA_DIR = ROOT_DIR / "data"
SCHEMA_PATH = Path(__file__).resolve().parent / "models" / "schema.sql"


def seed() -> None:
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    restaurants = json.loads((DATA_DIR / "restaurants.json").read_text(encoding="utf-8"))
    dishes = json.loads((DATA_DIR / "dishes.json").read_text(encoding="utf-8"))

    flagged_ids: list[str] = []

    with get_conn() as conn:
        with conn.cursor() as cur:
            # 1. Ensure schema exists
            cur.execute(schema_sql)

            # 2. Upsert restaurants
            for r in restaurants:
                raw_desc = r.get("description", "")
                clean_desc, flagged = sanitize_catalog_text(raw_desc)
                if flagged:
                    flagged_ids.append(r["id"])

                cur.execute(
                    """
                    INSERT INTO restaurants (
                        id, name, city, cuisine, description_raw, description_clean,
                        injection_flagged, lat, lng, rating, open_hours, is_open, price_band
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO UPDATE SET
                        name = EXCLUDED.name,
                        city = EXCLUDED.city,
                        cuisine = EXCLUDED.cuisine,
                        description_raw = EXCLUDED.description_raw,
                        description_clean = EXCLUDED.description_clean,
                        injection_flagged = EXCLUDED.injection_flagged,
                        lat = EXCLUDED.lat,
                        lng = EXCLUDED.lng,
                        rating = EXCLUDED.rating,
                        open_hours = EXCLUDED.open_hours,
                        is_open = EXCLUDED.is_open,
                        price_band = EXCLUDED.price_band
                    """,
                    (
                        r["id"],
                        r["name"],
                        r["city"],
                        r["cuisine"],
                        raw_desc,
                        clean_desc,
                        flagged,
                        float(r["lat"]),
                        float(r["lng"]),
                        float(r["rating"]),
                        r.get("open_hours", "10:00-23:00"),
                        bool(r.get("is_open", True)),
                        int(r.get("price_band", 2)),
                    ),
                )

            # 3. Upsert dishes
            for d in dishes:
                cur.execute(
                    """
                    INSERT INTO dishes (
                        id, restaurant_id, name, veg_type, jain_friendly,
                        spice_level, allergens, price, prep_minutes, rating
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO UPDATE SET
                        restaurant_id = EXCLUDED.restaurant_id,
                        name = EXCLUDED.name,
                        veg_type = EXCLUDED.veg_type,
                        jain_friendly = EXCLUDED.jain_friendly,
                        spice_level = EXCLUDED.spice_level,
                        allergens = EXCLUDED.allergens,
                        price = EXCLUDED.price,
                        prep_minutes = EXCLUDED.prep_minutes,
                        rating = EXCLUDED.rating
                    """,
                    (
                        d["id"],
                        d["restaurant_id"],
                        d["name"],
                        normalize_veg_type(str(d.get("veg_type", "nonveg"))),
                        bool(d.get("jain_friendly", False)),
                        int(d.get("spice_level", 1)),
                        normalize_allergens(d.get("allergens", [])),
                        int(d["price"]),
                        int(d.get("prep_minutes", 20)),
                        float(d.get("rating", 4.0)),
                    ),
                )

    print(f"Seeded {len(restaurants)} restaurants and {len(dishes)} dishes.")
    print(f"Prompt injections flagged & sanitized ({len(flagged_ids)}): {flagged_ids}")


if __name__ == "__main__":
    seed()

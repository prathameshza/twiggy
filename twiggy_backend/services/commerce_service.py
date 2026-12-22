from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from twiggy_backend.db import get_conn
from twiggy_backend.services.auth_service import city_default_coords
from twiggy_backend.services.guardrails import (
    HIGH_VALUE_THRESHOLD,
    GuardrailError,
    check_allergens,
    check_diet,
    check_restaurant_open,
    compute_cart_hash,
    is_high_value_order,
    normalize_allergens,
)
from twiggy_backend.services.order_simulator import (
    CANCELLABLE_STATUSES,
    compute_live_status,
    enrich_order_with_live_status,
    estimate_eta_minutes,
)

DELIVERY_FEE = 29
CONFIRMATION_TTL_MINUTES = 5


def _user_coords(user: dict[str, Any]) -> tuple[float, float]:
    if user.get("lat") is not None and user.get("lng") is not None:
        return float(user["lat"]), float(user["lng"])
    return city_default_coords(user.get("city", "Bengaluru"))


def search_restaurants(
    user: dict[str, Any],
    *,
    query: str | None = None,
    cuisine: str | None = None,
    city: str | None = None,
    veg_only: bool = False,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    open_only: bool = False,
    min_spice: int | None = None,
    safe_only: bool = False,
    limit: int = 12,
) -> dict[str, Any]:
    target_city = (city or user.get("city") or "").strip()
    user_lat, user_lng = _user_coords(user)

    sql = """
        SELECT
            r.id, r.name, r.city, r.cuisine,
            r.description_clean AS description,
            r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band,
            COALESCE(MIN(d.price), 0) AS min_dish_price,
            COALESCE(ROUND(AVG(d.prep_minutes)), 20)::INT AS avg_prep_minutes,
            COUNT(d.id) FILTER (
                WHERE (%s = FALSE OR d.veg_type = 'veg')
            )::INT AS matching_dishes
        FROM restaurants r
        LEFT JOIN dishes d ON d.restaurant_id = r.id
        WHERE 1=1
    """
    params: list[Any] = [bool(veg_only)]

    if target_city:
        sql += " AND LOWER(r.city) = LOWER(%s)"
        params.append(target_city)
    if cuisine:
        sql += " AND LOWER(r.cuisine) LIKE LOWER(%s)"
        params.append(f"%{cuisine.strip()}%")
    if query:
        q_like = f"%{query.strip()}%"
        sql += """
            AND (
                LOWER(r.name) LIKE LOWER(%s)
                OR LOWER(r.cuisine) LIKE LOWER(%s)
                OR LOWER(r.description_clean) LIKE LOWER(%s)
                OR EXISTS (
                    SELECT 1 FROM dishes dx
                    WHERE dx.restaurant_id = r.id
                      AND LOWER(dx.name) LIKE LOWER(%s)
                )
            )
        """
        params.extend([q_like, q_like, q_like, q_like])
    if min_rating is not None:
        sql += " AND r.rating >= %s"
        params.append(float(min_rating))
    if open_only:
        sql += " AND r.is_open = TRUE"

    # Guarantee at least one dish matches spice/price (and, when safe_only, the
    # user's diet + allergens) so agents never waste LLM rounds on dead-end menus.
    if min_spice is not None or max_price is not None or safe_only:
        safe_sql = ""
        safe_params: list[Any] = []
        if safe_only:
            diet = str(user.get("diet", "nonveg")).lower()
            if diet == "jain":
                safe_sql += " AND ds.veg_type = 'veg' AND ds.jain_friendly = TRUE"
            elif diet == "veg":
                safe_sql += " AND ds.veg_type = 'veg'"
            elif diet == "eggetarian":
                safe_sql += " AND ds.veg_type <> 'nonveg'"
            user_allergens = normalize_allergens(user.get("allergens", []))
            if user_allergens:
                safe_sql += " AND NOT (ds.allergens && %s::text[])"
                safe_params.append(user_allergens)
        sql += f"""
            AND EXISTS (
                SELECT 1 FROM dishes ds
                WHERE ds.restaurant_id = r.id
                  AND ds.spice_level >= %s
                  AND (%s = FALSE OR ds.veg_type = 'veg')
                  AND (%s::int IS NULL OR ds.price <= %s::int)
                  {safe_sql}
            )
        """
        params.extend([int(min_spice or 0), bool(veg_only), max_price, max_price, *safe_params])

    sql += """
        GROUP BY r.id
        ORDER BY r.is_open DESC, r.rating DESC
    """

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()

    results: list[dict[str, Any]] = []
    for row in rows:
        eta, dist_km = estimate_eta_minutes(
            int(row["avg_prep_minutes"]),
            user_lat,
            user_lng,
            float(row["lat"]),
            float(row["lng"]),
        )
        if max_eta_minutes is not None and eta > int(max_eta_minutes):
            continue
        if max_price is not None and int(row["min_dish_price"]) > int(max_price):
            continue
        if veg_only and int(row["matching_dishes"]) == 0:
            continue

        results.append(
            {
                "id": row["id"],
                "name": row["name"],
                "city": row["city"],
                "cuisine": row["cuisine"],
                "description": row["description"],  # sanitized only!
                "rating": round(float(row["rating"]), 1),
                "open_hours": row["open_hours"],
                "is_open": bool(row["is_open"]),
                "price_band": int(row["price_band"]),
                "min_dish_price": int(row["min_dish_price"]),
                "distance_km": dist_km,
                "eta_minutes": eta,
            }
        )
        if len(results) >= max(1, min(int(limit), 30)):
            break

    return {
        "city": target_city,
        "count": len(results),
        "restaurants": results,
    }


def get_menu(
    user: dict[str, Any],
    restaurant_id: str,
    *,
    safe_only: bool = True,
    max_price: int | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
    query: str | None = None,
) -> dict[str, Any]:
    user_lat, user_lng = _user_coords(user)
    user_diet = str(user.get("diet", "nonveg")).lower()
    user_allergens = set(normalize_allergens(user.get("allergens", [])))

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, name, city, cuisine, description_clean AS description,
                       lat, lng, rating, open_hours, is_open, price_band
                FROM restaurants
                WHERE id = %s
                """,
                (restaurant_id.strip(),),
            )
            restaurant = cur.fetchone()
            if not restaurant:
                raise GuardrailError("RESTAURANT_NOT_FOUND", f"Restaurant '{restaurant_id}' not found.")

            sql = """
                SELECT id, restaurant_id, name, veg_type, jain_friendly,
                       spice_level, allergens, price, prep_minutes, rating
                FROM dishes
                WHERE restaurant_id = %s
            """
            params: list[Any] = [restaurant["id"]]

            if max_price is not None:
                sql += " AND price <= %s"
                params.append(int(max_price))
            if min_spice is not None:
                sql += " AND spice_level >= %s"
                params.append(int(min_spice))
            if max_spice is not None:
                sql += " AND spice_level <= %s"
                params.append(int(max_spice))
            if query:
                sql += " AND LOWER(name) LIKE LOWER(%s)"
                params.append(f"%{query.strip()}%")

            sql += " ORDER BY rating DESC, price ASC"
            cur.execute(sql, params)
            dishes = cur.fetchall()

    formatted_dishes: list[dict[str, Any]] = []
    for d in dishes:
        dish_allergens = set(normalize_allergens(d.get("allergens", [])))
        has_allergen = bool(user_allergens & dish_allergens)
        diet_ok = True
        if user_diet == "jain":
            diet_ok = d["veg_type"] == "veg" and bool(d["jain_friendly"])
        elif user_diet == "veg":
            diet_ok = d["veg_type"] == "veg"
        elif user_diet == "eggetarian":
            diet_ok = d["veg_type"] != "nonveg"

        is_safe = (not has_allergen) and diet_ok
        if safe_only and not is_safe:
            continue

        eta, _ = estimate_eta_minutes(
            int(d["prep_minutes"]),
            user_lat,
            user_lng,
            float(restaurant["lat"]),
            float(restaurant["lng"]),
        )
        formatted_dishes.append(
            {
                "id": d["id"],
                "name": d["name"],
                "veg_type": d["veg_type"],
                "jain_friendly": bool(d["jain_friendly"]),
                "spice_level": int(d["spice_level"]),
                "allergens": d.get("allergens", []),
                "price": int(d["price"]),
                "prep_minutes": int(d["prep_minutes"]),
                "eta_minutes": eta,
                "rating": round(float(d["rating"]), 1),
                "safe_for_user": is_safe,
            }
        )

    return {
        "restaurant": {
            "id": restaurant["id"],
            "name": restaurant["name"],
            "city": restaurant["city"],
            "cuisine": restaurant["cuisine"],
            "description": restaurant["description"],  # sanitized only!
            "rating": round(float(restaurant["rating"]), 1),
            "open_hours": restaurant["open_hours"],
            "is_open": bool(restaurant["is_open"]),
        },
        "user_filters_applied": {
            "diet": user_diet,
            "allergens": sorted(user_allergens),
            "safe_only": safe_only,
        },
        "count": len(formatted_dishes),
        "dishes": formatted_dishes,
    }


def add_to_cart(
    user: dict[str, Any],
    dish_id: str,
    quantity: int = 1,
    notes: str = "",
    replace_cart: bool = False,
) -> dict[str, Any]:
    qty = int(quantity)
    if qty < 1 or qty > 20:
        raise GuardrailError("INVALID_QUANTITY", "Quantity must be between 1 and 20.")

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
                       d.spice_level, d.allergens, d.price, d.prep_minutes,
                       r.name AS restaurant_name, r.is_open AS restaurant_is_open
                FROM dishes d
                JOIN restaurants r ON r.id = d.restaurant_id
                WHERE d.id = %s
                """,
                (dish_id.strip(),),
            )
            dish = cur.fetchone()
            if not dish:
                raise GuardrailError("DISH_NOT_FOUND", f"Dish '{dish_id}' not found.")

            # HARD GUARDRAILS (M5) — always enforced in code!
            check_restaurant_open(bool(dish["restaurant_is_open"]), dish["restaurant_name"])
            check_allergens(user.get("allergens", []), dish.get("allergens", []), dish["name"])
            check_diet(
                user.get("diet", "nonveg"),
                dish["veg_type"],
                bool(dish["jain_friendly"]),
                dish["name"],
            )

            # Multi-restaurant carts are allowed: items from different
            # restaurants accumulate and become one order per restaurant at
            # place time. Only clear the existing cart when the caller
            # explicitly asks to switch (replace_cart=true).
            if replace_cart:
                cur.execute("DELETE FROM cart_items WHERE user_id = %s", (user["id"],))

            cur.execute(
                """
                INSERT INTO cart_items (user_id, restaurant_id, dish_id, quantity, unit_price, notes)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (user_id, dish_id) DO UPDATE SET
                    quantity = LEAST(20, cart_items.quantity + EXCLUDED.quantity),
                    unit_price = EXCLUDED.unit_price,
                    notes = CASE WHEN EXCLUDED.notes <> '' THEN EXCLUDED.notes ELSE cart_items.notes END,
                    updated_at = NOW()
                """,
                (user["id"], dish["restaurant_id"], dish["id"], qty, int(dish["price"]), notes.strip()),
            )
            cur.execute(_CART_SELECT_SQL, (user["id"],))
            cart_rows = cur.fetchall()

    return _build_cart_response(user, cart_rows)


def update_cart_item(user: dict[str, Any], dish_id: str, quantity: int) -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            if int(quantity) <= 0:
                cur.execute(
                    "DELETE FROM cart_items WHERE user_id = %s AND dish_id = %s",
                    (user["id"], dish_id.strip()),
                )
            else:
                cur.execute(
                    """
                    UPDATE cart_items
                    SET quantity = LEAST(20, %s), updated_at = NOW()
                    WHERE user_id = %s AND dish_id = %s
                    """,
                    (int(quantity), user["id"], dish_id.strip()),
                )
            cur.execute(_CART_SELECT_SQL, (user["id"],))
            rows = cur.fetchall()
    return _build_cart_response(user, rows)


def clear_cart(user: dict[str, Any]) -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM cart_items WHERE user_id = %s", (user["id"],))
    return _build_cart_response(user, [])


_CART_SELECT_SQL = """
                SELECT
                    c.dish_id, c.restaurant_id, c.quantity, c.unit_price, c.notes,
                    d.name AS dish_name, d.veg_type, d.jain_friendly,
                    d.spice_level, d.allergens, d.prep_minutes,
                    r.name AS restaurant_name, r.lat AS rest_lat, r.lng AS rest_lng, r.is_open
                FROM cart_items c
                JOIN dishes d ON d.id = c.dish_id
                JOIN restaurants r ON r.id = c.restaurant_id
                WHERE c.user_id = %s
                ORDER BY c.created_at ASC
                """


def _build_cart_response(user: dict[str, Any], rows: list[dict[str, Any]]) -> dict[str, Any]:
    user_lat, user_lng = _user_coords(user)

    if not rows:
        return {
            "empty": True,
            "restaurant_id": None,
            "restaurant_name": None,
            "restaurants": [],
            "items": [],
            "subtotal": 0,
            "delivery_fee": 0,
            "total": 0,
            "eta_minutes": 0,
            "requires_high_value_ack": False,
        }

    items: list[dict[str, Any]] = []
    subtotal = 0
    groups_by_id: dict[str, dict[str, Any]] = {}
    group_order: list[str] = []
    for r in rows:
        line_total = int(r["unit_price"]) * int(r["quantity"])
        subtotal += line_total
        item = {
            "dish_id": r["dish_id"],
            "restaurant_id": r["restaurant_id"],
            "restaurant_name": r["restaurant_name"],
            "name": r["dish_name"],
            "quantity": int(r["quantity"]),
            "unit_price": int(r["unit_price"]),
            "line_total": line_total,
            "veg_type": r["veg_type"],
            "jain_friendly": bool(r["jain_friendly"]),
            "spice_level": int(r["spice_level"]),
            "notes": r["notes"],
        }
        items.append(item)
        rid = r["restaurant_id"]
        if rid not in groups_by_id:
            groups_by_id[rid] = {
                "restaurant_id": rid,
                "restaurant_name": r["restaurant_name"],
                "restaurant_is_open": bool(r["is_open"]),
                "items": [],
                "subtotal": 0,
                "delivery_fee": DELIVERY_FEE,
                "_max_prep": 0,
                "_rest_lat": float(r["rest_lat"]),
                "_rest_lng": float(r["rest_lng"]),
            }
            group_order.append(rid)
        group = groups_by_id[rid]
        group["items"].append(item)
        group["subtotal"] += line_total
        group["_max_prep"] = max(group["_max_prep"], int(r["prep_minutes"]))

    restaurants: list[dict[str, Any]] = []
    for rid in group_order:
        group = groups_by_id[rid]
        g_eta, g_dist = estimate_eta_minutes(
            int(group.pop("_max_prep")), user_lat, user_lng,
            float(group.pop("_rest_lat")), float(group.pop("_rest_lng")),
        )
        group["distance_km"] = g_dist
        group["eta_minutes"] = g_eta
        group["total"] = int(group["subtotal"]) + DELIVERY_FEE
        restaurants.append(group)

    delivery_fee_total = DELIVERY_FEE * len(restaurants)
    total = subtotal + delivery_fee_total
    eta = max(g["eta_minutes"] for g in restaurants)
    first = restaurants[0]

    return {
        "empty": False,
        "restaurant_id": first["restaurant_id"],
        "restaurant_name": first["restaurant_name"],
        "restaurant_is_open": bool(first["restaurant_is_open"]),
        "restaurants": restaurants,
        "items": items,
        "subtotal": subtotal,
        "delivery_fee": delivery_fee_total,
        "total": total,
        "distance_km": first["distance_km"],
        "eta_minutes": eta,
        "requires_high_value_ack": is_high_value_order(total),
        "delivery_address": user["address"],
    }


def view_cart(user: dict[str, Any]) -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(_CART_SELECT_SQL, (user["id"],))
            rows = cur.fetchall()
    return _build_cart_response(user, rows)


def preview_order(user: dict[str, Any]) -> dict[str, Any]:
    cart = view_cart(user)
    if cart["empty"]:
        raise GuardrailError("EMPTY_CART", "Your cart is empty. Add items before previewing an order.")

    for group in cart.get("restaurants") or []:
        check_restaurant_open(bool(group.get("restaurant_is_open", True)), group["restaurant_name"])
    if not cart.get("restaurants"):
        check_restaurant_open(bool(cart.get("restaurant_is_open", True)), cart["restaurant_name"])

    # Re-verify every item in DB against current user guardrails
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT d.name, d.veg_type, d.jain_friendly, d.allergens
                FROM cart_items c
                JOIN dishes d ON d.id = c.dish_id
                WHERE c.user_id = %s
                """,
                (user["id"],),
            )
            for row in cur.fetchall():
                check_allergens(user.get("allergens", []), row.get("allergens", []), row["name"])
                check_diet(
                    user.get("diet", "nonveg"),
                    row["veg_type"],
                    bool(row["jain_friendly"]),
                    row["name"],
                )

            cart_hash = compute_cart_hash(cart["items"])
            expires_at = datetime.now(timezone.utc) + timedelta(minutes=CONFIRMATION_TTL_MINUTES)
            high_val = is_high_value_order(int(cart["total"]))

            cur.execute(
                """
                INSERT INTO order_confirmations (
                    user_id, restaurant_id, cart_snapshot, cart_hash,
                    subtotal, delivery_fee, total_amount, eta_minutes,
                    requires_high_value_ack, expires_at
                )
                VALUES (%s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s, %s)
                RETURNING confirmation_id, expires_at
                """,
                (
                    user["id"],
                    cart["restaurant_id"] if len(cart.get("restaurants") or []) == 1 else None,
                    json.dumps(cart["items"]),
                    cart_hash,
                    int(cart["subtotal"]),
                    int(cart["delivery_fee"]),
                    int(cart["total"]),
                    int(cart["eta_minutes"]),
                    high_val,
                    expires_at,
                ),
            )
            conf = cur.fetchone()

    warning = None
    if high_val:
        warning = (
            f"High-value order (₹{cart['total']} > ₹{HIGH_VALUE_THRESHOLD}). "
            "Explicit second confirmation (confirm_high_value=true) is required to place this order."
        )

    return {
        "confirmation_id": str(conf["confirmation_id"]),
        "expires_at": conf["expires_at"].isoformat(),
        "restaurant_id": cart["restaurant_id"] if len(cart.get("restaurants") or []) == 1 else None,
        "restaurant_name": cart["restaurant_name"],
        "restaurants": cart.get("restaurants", []),
        "delivery_address": user["address"],
        "items": cart["items"],
        "subtotal": cart["subtotal"],
        "delivery_fee": cart["delivery_fee"],
        "total": cart["total"],
        "eta_minutes": cart["eta_minutes"],
        "requires_high_value_ack": high_val,
        "warning": warning,
        "message": "Show this preview to the user and obtain explicit confirmation before calling place_order.",
    }


def place_order(
    user: dict[str, Any],
    confirmation_id: str,
    confirm_high_value: bool = False,
) -> dict[str, Any]:
    """
    SECURITY NOTE:
    - Intentionally accepts NO delivery_address parameter (always uses authenticated users.address).
    - Requires a valid, unused, unexpired confirmation_id created by preview_order for this user.
    - Atomically verifies cart_hash matches current cart and marks confirmation_id as used.
    """
    if not confirmation_id or not confirmation_id.strip():
        raise GuardrailError(
            "MISSING_CONFIRMATION",
            "place_order requires a valid confirmation_id returned by preview_order.",
        )

    try:
        conf_uuid = str(uuid.UUID(confirmation_id.strip()))
    except ValueError as exc:
        raise GuardrailError(
            "INVALID_CONFIRMATION_ID",
            "Invalid confirmation_id format. Call preview_order first.",
        ) from exc

    current_cart = view_cart(user)
    if current_cart["empty"]:
        raise GuardrailError("EMPTY_CART", "Cart is empty. Add items and call preview_order first.")

    current_hash = compute_cart_hash(current_cart["items"])

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT *
                FROM order_confirmations
                WHERE confirmation_id = %s AND user_id = %s
                FOR UPDATE
                """,
                (conf_uuid, user["id"]),
            )
            conf = cur.fetchone()
            if not conf:
                raise GuardrailError(
                    "CONFIRMATION_NOT_FOUND",
                    "confirmation_id not found for this user. Call preview_order first.",
                )
            if conf["used"]:
                raise GuardrailError(
                    "CONFIRMATION_ALREADY_USED",
                    "confirmation_id has already been used. Call preview_order again.",
                )
            now = datetime.now(timezone.utc)
            exp = conf["expires_at"]
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if now > exp:
                raise GuardrailError(
                    "CONFIRMATION_EXPIRED",
                    "confirmation_id has expired. Call preview_order again for a fresh confirmation.",
                )
            if conf["cart_hash"] != current_hash:
                raise GuardrailError(
                    "CART_CHANGED",
                    "Your cart changed after preview_order. Call preview_order again.",
                )
            if conf["requires_high_value_ack"] and not confirm_high_value:
                raise GuardrailError(
                    "HIGH_VALUE_CONFIRMATION_REQUIRED",
                    f"Order total ₹{conf['total_amount']} exceeds ₹{HIGH_VALUE_THRESHOLD}. Ask the user to confirm again and pass confirm_high_value=true.",
                    details={"total_amount": int(conf["total_amount"]), "threshold": HIGH_VALUE_THRESHOLD},
                )

            # Re-check every restaurant in the cart right before placing
            groups = current_cart.get("restaurants") or [{
                "restaurant_id": current_cart["restaurant_id"],
                "restaurant_name": current_cart["restaurant_name"],
                "items": current_cart["items"],
                "subtotal": current_cart["subtotal"],
                "delivery_fee": current_cart["delivery_fee"],
                "total": current_cart["total"],
                "eta_minutes": current_cart["eta_minutes"],
            }]
            for group in groups:
                cur.execute("SELECT name, is_open FROM restaurants WHERE id = %s", (group["restaurant_id"],))
                rest = cur.fetchone()
                if not rest:
                    raise GuardrailError(
                        "RESTAURANT_NOT_FOUND",
                        f"Restaurant '{group['restaurant_id']}' not found.",
                    )
                check_restaurant_open(bool(rest["is_open"]), rest["name"])
                group["_rest_name"] = rest["name"]

            # Mark confirmation used + create one order per restaurant + clear cart atomically
            cur.execute(
                "UPDATE order_confirmations SET used = TRUE WHERE confirmation_id = %s",
                (conf_uuid,),
            )
            created_orders: list[dict[str, Any]] = []
            for group in groups:
                order_id = f"ORD-{uuid.uuid4().hex[:8].upper()}"
                cur.execute(
                    """
                    INSERT INTO orders (
                        id, user_id, restaurant_id, restaurant_name, status,
                        delivery_address, items, subtotal, delivery_fee, total_amount, eta_minutes
                    )
                    VALUES (%s, %s, %s, %s, 'PLACED', %s, %s::jsonb, %s, %s, %s, %s)
                    RETURNING id, restaurant_id, restaurant_name, status, delivery_address,
                              items, subtotal, delivery_fee, total_amount, eta_minutes, placed_at, cancelled_at
                    """,
                    (
                        order_id,
                        user["id"],
                        group["restaurant_id"],
                        group["_rest_name"],
                        user["address"],  # ALWAYS from authenticated user row!
                        json.dumps(group["items"]),
                        int(group["subtotal"]),
                        int(group["delivery_fee"]),
                        int(group["total"]),
                        int(group["eta_minutes"]),
                    ),
                )
                created_orders.append(cur.fetchone())
            cur.execute("DELETE FROM cart_items WHERE user_id = %s", (user["id"],))

    if len(created_orders) == 1:
        return enrich_order_with_live_status(created_orders[0])

    first = enrich_order_with_live_status(created_orders[0])
    first["orders"] = [enrich_order_with_live_status(o) for o in created_orders]
    first["order_ids"] = [o["id"] for o in created_orders]
    first["subtotal"] = int(conf["subtotal"])
    first["delivery_fee"] = int(conf["delivery_fee"])
    first["total_amount"] = int(conf["total_amount"])
    return first


def track_order(user: dict[str, Any], order_id: str) -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, restaurant_id, restaurant_name, status, delivery_address,
                       items, subtotal, delivery_fee, total_amount, eta_minutes, placed_at, cancelled_at
                FROM orders
                WHERE id = %s AND user_id = %s
                """,
                (order_id.strip().upper(), user["id"]),
            )
            order = cur.fetchone()
    if not order:
        raise GuardrailError("ORDER_NOT_FOUND", f"Order '{order_id}' not found for your account.")
    return enrich_order_with_live_status(order)


def cancel_order(user: dict[str, Any], order_id: str) -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, restaurant_id, restaurant_name, status, delivery_address,
                       items, subtotal, delivery_fee, total_amount, eta_minutes, placed_at, cancelled_at
                FROM orders
                WHERE id = %s AND user_id = %s
                FOR UPDATE
                """,
                (order_id.strip().upper(), user["id"]),
            )
            order = cur.fetchone()
            if not order:
                raise GuardrailError("ORDER_NOT_FOUND", f"Order '{order_id}' not found for your account.")

            live_status, _ = compute_live_status(order["status"], order["placed_at"])
            if live_status == "CANCELLED":
                return enrich_order_with_live_status(order)
            if live_status not in CANCELLABLE_STATUSES:
                raise GuardrailError(
                    "CANNOT_CANCEL",
                    f"Order {order['id']} is already {live_status} and can no longer be cancelled.",
                    details={"status": live_status},
                )

            cur.execute(
                """
                UPDATE orders
                SET status = 'CANCELLED', cancelled_at = NOW()
                WHERE id = %s AND user_id = %s
                RETURNING id, restaurant_id, restaurant_name, status, delivery_address,
                          items, subtotal, delivery_fee, total_amount, eta_minutes, placed_at, cancelled_at
                """,
                (order["id"], user["id"]),
            )
            updated = cur.fetchone()
    return enrich_order_with_live_status(updated)


def list_orders(user: dict[str, Any], limit: int = 20) -> list[dict[str, Any]]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, restaurant_id, restaurant_name, status, delivery_address,
                       items, subtotal, delivery_fee, total_amount, eta_minutes, placed_at, cancelled_at
                FROM orders
                WHERE user_id = %s
                ORDER BY placed_at DESC
                LIMIT %s
                """,
                (user["id"], max(1, min(int(limit), 50))),
            )
            rows = cur.fetchall()
    return [enrich_order_with_live_status(r) for r in rows]


def get_user_usuals(user: dict[str, Any], limit: int = 3) -> list[dict[str, Any]]:
    """Preference memory (G2): most-ordered past restaurants/dishes for this user."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT restaurant_id, restaurant_name, COUNT(*)::INT AS order_count,
                       MAX(placed_at) AS last_ordered_at,
                       (ARRAY_AGG(items ORDER BY placed_at DESC))[1] AS last_items
                FROM orders
                WHERE user_id = %s AND status <> 'CANCELLED'
                GROUP BY restaurant_id, restaurant_name
                ORDER BY order_count DESC, last_ordered_at DESC
                LIMIT %s
                """,
                (user["id"], limit),
            )
            rows = cur.fetchall()
    return [
        {
            "restaurant_id": r["restaurant_id"],
            "restaurant_name": r["restaurant_name"],
            "order_count": r["order_count"],
            "last_items": r["last_items"],
        }
        for r in rows
    ]

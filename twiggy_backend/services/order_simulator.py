from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any

# Serverless-safe deterministic lifecycle milestones (seconds after placed_at)
STATUS_TIMELINE: list[tuple[int, str]] = [
    (0, "PLACED"),
    (20, "ACCEPTED"),
    (45, "PREPARING"),
    (90, "OUT_FOR_DELIVERY"),
    (150, "DELIVERED"),
]

CANCELLABLE_STATUSES = {"PLACED", "ACCEPTED"}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    return r * 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def estimate_eta_minutes(
    prep_minutes: int,
    user_lat: float,
    user_lng: float,
    rest_lat: float,
    rest_lng: float,
) -> tuple[int, float]:
    """Return (eta_minutes, distance_km). ETA = prep_minutes + distance-based travel."""
    dist_km = round(haversine_km(user_lat, user_lng, rest_lat, rest_lng), 2)
    # ~3 min/km city traffic + 4 min pickup/handoff buffer (capped cleanly for demo)
    travel_minutes = max(5, round(dist_km * 3.0) + 4)
    return int(prep_minutes) + int(travel_minutes), dist_km


def compute_live_status(stored_status: str, placed_at: datetime) -> tuple[str, int]:
    """Compute current status deterministically from elapsed seconds since placed_at."""
    if stored_status == "CANCELLED":
        return "CANCELLED", 0

    now = datetime.now(timezone.utc)
    if placed_at.tzinfo is None:
        placed_at = placed_at.replace(tzinfo=timezone.utc)
    elapsed = max(0, int((now - placed_at).total_seconds()))

    current = "PLACED"
    for threshold, state in STATUS_TIMELINE:
        if elapsed >= threshold:
            current = state
    return current, elapsed


def enrich_order_with_live_status(order: dict[str, Any]) -> dict[str, Any]:
    live_status, elapsed_s = compute_live_status(order["status"], order["placed_at"])
    result = dict(order)
    result["status"] = live_status
    result["elapsed_seconds"] = elapsed_s
    result["cancellable"] = live_status in CANCELLABLE_STATUSES
    if hasattr(result.get("placed_at"), "isoformat"):
        result["placed_at"] = result["placed_at"].isoformat()
    if result.get("cancelled_at") and hasattr(result["cancelled_at"], "isoformat"):
        result["cancelled_at"] = result["cancelled_at"].isoformat()
    return result

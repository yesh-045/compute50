from __future__ import annotations

from datetime import UTC, datetime
from math import isfinite


def utcnow() -> datetime:
    return datetime.now(UTC)


def iso_utc(value: datetime | str | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if value.tzinfo is None:
        raise ValueError("timestamps must be timezone-aware")
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def validate_coordinates(latitude: float, longitude: float) -> None:
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        raise ValueError("latitude must be -90..90 and longitude -180..180")


def validate_numeric(value: float | int | None, unit: str | None = None) -> None:
    if value is not None and (not isinstance(value, (int, float)) or not isfinite(value)):
        raise ValueError("value must be a finite number or null")
    if unit is not None and not unit.strip():
        raise ValueError("unit cannot be blank")


def freshness_status(retrieved_at: str | None, data_type: str, thresholds: dict[str, int]) -> str:
    if not retrieved_at:
        return "unknown"
    age = utcnow() - datetime.fromisoformat(retrieved_at.replace("Z", "+00:00"))
    threshold = thresholds.get(data_type, 24)
    if age.total_seconds() <= threshold * 1800:
        return "fresh"
    if age.total_seconds() <= threshold * 3600:
        return "aging"
    return "stale"


def coordinate_distance_km(a_lat: float, a_lon: float, b_lat: float, b_lon: float) -> float:
    # Suitable only for a quality warning, not GIS analysis.
    from math import asin, cos, radians, sin, sqrt
    dlat, dlon = radians(b_lat - a_lat), radians(b_lon - a_lon)
    h = sin(dlat / 2) ** 2 + cos(radians(a_lat)) * cos(radians(b_lat)) * sin(dlon / 2) ** 2
    return 6371.0088 * 2 * asin(sqrt(h))

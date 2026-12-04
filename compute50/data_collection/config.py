from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path


@dataclass(frozen=True)
class Location:
    location_id: str
    name: str
    latitude: float
    longitude: float


@dataclass(frozen=True)
class CollectionSettings:
    database_path: Path
    raw_data_path: Path
    locations: tuple[Location, ...]
    timeout_seconds: int = 20
    retry_count: int = 2
    forecast_days: int = 7
    timezone: str = "Asia/Kolkata"
    open_meteo_url: str = "https://api.open-meteo.com/v1/forecast"
    archive_url: str = "https://archive-api.open-meteo.com/v1/archive"
    flood_url: str = "https://flood-api.open-meteo.com/v1/flood"
    elevation_url: str = "https://api.open-meteo.com/v1/elevation"
    osrm_url: str = "https://router.project-osrm.org/route/v1/driving"
    overpass_url: str = "https://overpass-api.de/api/interpreter"
    nasa_power_url: str = "https://power.larc.nasa.gov/api/temporal/daily/point"
    imd_api_key: str | None = None
    freshness_hours: dict[str, int] = field(default_factory=lambda: {
        "forecast": 6, "official_alert": 1, "road_report": 12,
        "historical_reanalysis": 24 * 14, "elevation": 24 * 365,
    })


def default_settings(base_path: str | Path | None = None) -> CollectionSettings:
    root = Path(base_path or os.getenv("SUPPLYGUARD_DATA_PATH", "data"))
    location_file = Path(__file__).with_name("locations.json")
    locations = tuple(Location(**row) for row in json.loads(location_file.read_text(encoding="utf-8")))
    configured_database = os.getenv("SUPPLYGUARD_DATABASE_URL")
    database_path = Path(configured_database.removeprefix("sqlite:///") if configured_database else root / "supplyguard.db")
    return CollectionSettings(
        database_path=database_path,
        raw_data_path=root / "raw",
        locations=locations,
        timeout_seconds=int(os.getenv("SUPPLYGUARD_TIMEOUT_SECONDS", "20")),
        retry_count=int(os.getenv("SUPPLYGUARD_RETRY_COUNT", "2")),
        imd_api_key=os.getenv("IMD_API_KEY"),
    )


def validate_date_range(start_date: str, end_date: str) -> None:
    start, end = date.fromisoformat(start_date), date.fromisoformat(end_date)
    if start > end:
        raise ValueError("start_date must be on or before end_date")

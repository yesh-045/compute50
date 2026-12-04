"""Auditable data ingestion for the SupplyGuard demonstration corridor.

This package is deliberately independent from the planning demo.  Its records retain
source, retrieval and model/observation semantics before any downstream use.
"""

from .config import CollectionSettings, Location, default_settings
from .orchestrator import IngestionService
from .storage import DataStore

__all__ = ["CollectionSettings", "DataStore", "IngestionService", "Location", "default_settings"]

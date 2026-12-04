from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, timedelta
from typing import Callable

from .config import CollectionSettings
from .connectors import OpenMeteoConnector, SourceError
from .quality import iso_utc, utcnow
from .storage import DataStore


class IngestionService:
    """Each source runs independently; one failed source never aborts the batch."""
    def __init__(self, settings: CollectionSettings, store: DataStore):
        self.settings, self.store = settings, store
        self.open_meteo = OpenMeteoConnector(settings)
    def available_sources(self) -> dict:
        return {"open_meteo_forecast":{"available":True,"description":"Modelled weather forecast"},"open_meteo_archive":{"available":True,"description":"Modelled historical reanalysis"},"open_meteo_elevation":{"available":True,"description":"90 m DEM elevation"},"imd":{"available":bool(self.settings.imd_api_key),"status":"configured" if self.settings.imd_api_key else "authentication_required"},"sachet":{"available":False,"status":"manual_feed_configuration_required"},"apsac":{"available":False,"status":"manual_import_required"}}
    def ingest(self, source: str, *, start_date: str | None = None, end_date: str | None = None) -> dict:
        handlers: dict[str, Callable] = {"open_meteo_forecast":self.open_meteo.forecast,"open_meteo_elevation":self.open_meteo.elevation,"open_meteo_archive":lambda:self.open_meteo.historical(start_date or str(date.today()-timedelta(days=7)),end_date or str(date.today()))}
        if source not in handlers:
            status=self.available_sources().get(source,{}).get("status", "not_implemented")
            return {"source":source,"status":status,"records_written":0}
        job=self.store.start_job(source)
        try:
            records,payload,url=handlers[source](); raw_id=self.store.save_raw(source,payload,url); [r.update(raw_record_reference=raw_id) for r in records]
            written=self.store.save_records(records); self.store.finish_job(job,source,written); return {"source":source,"status":"succeeded","records_written":written,"raw_record_id":raw_id}
        except Exception as exc:
            self.store.finish_job(job,source,error=str(exc)); return {"source":source,"status":"failed","records_written":0,"error":str(exc)}
    def ingest_all(self, **kwargs) -> list[dict]:
        sources=("open_meteo_forecast","open_meteo_elevation","open_meteo_archive")
        with ThreadPoolExecutor(max_workers=3) as pool:
            return [future.result() for future in as_completed([pool.submit(self.ingest,s,**kwargs) for s in sources])]

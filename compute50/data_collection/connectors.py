from __future__ import annotations

import json
import time
from datetime import UTC, datetime
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .config import CollectionSettings, validate_date_range
from .quality import iso_utc, utcnow


class SourceError(RuntimeError): pass


class JsonClient:
    def __init__(self, settings: CollectionSettings): self.settings = settings
    def get(self, url: str, params: dict[str, Any]) -> tuple[Any, str]:
        request_url = url + "?" + urlencode({k: v for k, v in params.items() if v is not None})
        error = None
        for attempt in range(self.settings.retry_count + 1):
            try:
                request = Request(request_url, headers={"User-Agent": "SupplyGuardAI/1.0 (hackathon data collector)"})
                with urlopen(request, timeout=self.settings.timeout_seconds) as response:
                    return json.loads(response.read().decode("utf-8")), request_url
            except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as exc:
                error = exc
                if attempt < self.settings.retry_count: time.sleep(2 ** attempt)
        raise SourceError(f"request failed: {error}")


class OpenMeteoConnector:
    forecast_metrics = ("precipitation", "rain", "snowfall", "wind_gusts_10m", "visibility", "soil_moisture_0_to_1cm", "freezing_level_height", "temperature_2m", "relative_humidity_2m", "wind_speed_10m", "weather_code")
    def __init__(self, settings: CollectionSettings, client: JsonClient | None = None): self.settings, self.client = settings, client or JsonClient(settings)
    def _locations(self): return self.settings.locations
    def forecast(self) -> tuple[list[dict], Any, str]:
        locations = self._locations(); payload, url = self.client.get(self.settings.open_meteo_url, {"latitude": ",".join(str(x.latitude) for x in locations), "longitude": ",".join(str(x.longitude) for x in locations), "hourly": ",".join(self.forecast_metrics), "forecast_days": self.settings.forecast_days, "timezone": self.settings.timezone})
        responses = payload if isinstance(payload, list) else [payload]
        if len(responses) != len(locations): raise SourceError("Open-Meteo response count does not match requested locations")
        retrieved, records = iso_utc(utcnow()), []
        for loc, response in zip(locations, responses, strict=True):
            hourly = response.get("hourly", {}); times = hourly.get("time", [])
            for index, valid in enumerate(times):
                for metric in self.forecast_metrics:
                    values = hourly.get(metric)
                    records.append(self._record("open_meteo_forecast", url, loc, metric, values[index] if isinstance(values, list) and index < len(values) else None, valid, retrieved, response))
        return records, payload, url
    def historical(self, start_date: str, end_date: str) -> tuple[list[dict], Any, str]:
        validate_date_range(start_date, end_date); records=[]; raw=[]; last_url=""
        for loc in self._locations():
            response, url = self.client.get(self.settings.archive_url, {"latitude":loc.latitude,"longitude":loc.longitude,"start_date":start_date,"end_date":end_date,"daily":"precipitation_sum,rain_sum,temperature_2m_mean,wind_speed_10m_max","timezone":self.settings.timezone}); raw.append(response); last_url=url
            daily=response.get("daily", {}); retrieved=iso_utc(utcnow())
            for i, valid in enumerate(daily.get("time", [])):
                for key, metric in (("precipitation_sum","precipitation"),("rain_sum","rain"),("temperature_2m_mean","temperature_2m"),("wind_speed_10m_max","wind_speed_10m")):
                    values=daily.get(key); records.append(self._record("open_meteo_archive",url,loc,metric,values[i] if isinstance(values,list) and i<len(values) else None,valid,retrieved,response,"historical_reanalysis","modelled_reanalysis"))
        return records, raw, last_url
    def elevation(self) -> tuple[list[dict], Any, str]:
        locs=self._locations(); payload,url=self.client.get(self.settings.elevation_url,{"latitude":",".join(str(x.latitude) for x in locs),"longitude":",".join(str(x.longitude) for x in locs)})
        elevations=payload.get("elevation",[]) if isinstance(payload,dict) else []
        retrieved=iso_utc(utcnow()); records=[]
        for i,loc in enumerate(locs): records.append(self._record("open_meteo_elevation",url,loc,"elevation",elevations[i] if i<len(elevations) else None,None,retrieved,payload,"terrain_model","modelled_dem",unit="m",metadata={"resolution":"90 m DEM"}))
        return records,payload,url
    def _record(self, source,url,loc,metric,value,valid,retrieved,response,data_type="forecast",classification="modelled_forecast",unit=None,metadata=None):
        units=response.get("hourly_units",{}) if isinstance(response,dict) else {}; units={**units, **(response.get("daily_units",{}) if isinstance(response,dict) else {})}
        return {"source_name":source,"source_url":url,"location_id":loc.location_id,"latitude":loc.latitude,"longitude":loc.longitude,"valid_time":valid+"T00:00:00+05:30" if valid and "T" not in valid else valid,"issued_at":retrieved,"retrieved_at":retrieved,"data_type":data_type,"classification":classification,"metric":metric,"value":value,"unit":unit or units.get(metric) or units.get(metric+"_sum") or None,"verification_status":"unverified","quality_flags":["missing_value"] if value is None else [],"metadata":metadata or {"returned_latitude":response.get("latitude"),"returned_longitude":response.get("longitude")}}

# SupplyGuard data collection

The collection package is separate from the offline dispatch simulator. It stores raw responses under `data/raw/` and normalized records in SQLite at `data/supplyguard.db`; source data is never presented as a verified field observation unless the source itself supplies that evidence.

## Windows setup and smoke test

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\uvicorn.exe compute50.data_collection.api:app --reload
# Separate terminal, live public-source smoke test:
Invoke-RestMethod -Method Post http://127.0.0.1:8000/api/data/ingest/open_meteo_forecast
Invoke-RestMethod -Method Post http://127.0.0.1:8000/api/data/ingest/open_meteo_elevation
```

API documentation is available at `/docs`. Key endpoints are `GET /api/data/locations`, `GET /api/data/sources`, `GET /api/data/status`, `POST /api/data/ingest/{source}`, `POST /api/data/ingest/all`, `GET /api/data/weather`, and `GET /api/data/elevation`. Results are paginated through `limit` and `offset` where applicable. CSV templates are served at `/api/data/templates/{inventory|consumption|deliveries|vehicles|road_reports}` and uploads use `/api/data/import/{dataset}`.

## Semantics and status

All stored timestamps are timezone-aware UTC. Open-Meteo forecast values are `modelled_forecast`, and archive data are `modelled_reanalysis`; neither are rain-gauge observations. Elevation is labelled as the Open-Meteo 90 m DEM. IMD is `authentication_required` until an API key and documented endpoint contract are provided. SACHET requires an official Arunachal Pradesh feed URL; APSAC imports are manual and versioned. Overpass/OSRM, Flood, NASA POWER, Copernicus DEM and the NASA landslide catalogue are intentionally pending source-specific connectors rather than guessed endpoints or fake data.

No live request was made as part of the automated test suite. Run the smoke commands above to record a real successful fetch. The current scheduled-refresh integration point is `IngestionService.ingest_all`; invoke it from the host scheduler at configured intervals (forecast 3-6h, historical/manual, GIS/manual) rather than polling inside every API request.

## Downstream contract

`records` preserves `source_name`, `source_url`, source identity, location/coordinates, valid/issued/retrieved times, type/classification, unit, verification, quality flags, raw reference and metadata. Query `/api/data/weather` to export cleaned weather; raw payloads stay separate. Logistics rows imported with `source=synthetic` or `verification_status=simulated` retain the `simulated` classification and are never silently represented as real.

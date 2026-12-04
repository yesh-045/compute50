from __future__ import annotations

from fastapi import FastAPI, HTTPException, Query, UploadFile
from fastapi.responses import PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path

from ..desk_api import router as desk_router

from .config import default_settings
from .imports import csv_template, normalized_import_records, parse_csv
from .orchestrator import IngestionService
from .quality import iso_utc, utcnow
from .storage import DataStore

settings=default_settings(); store=DataStore(settings.database_path,settings.raw_data_path,settings.freshness_hours); service=IngestionService(settings,store)
app=FastAPI(title="SupplyGuard Data Collection API", version="1.0")
app.include_router(desk_router)

@app.get("/api/data/locations")
def locations(): return [x.__dict__ for x in settings.locations]
@app.get("/api/data/sources")
def sources(): return {"registry":service.available_sources(), **store.status()}
@app.get("/api/data/status")
def status(): return store.status()
@app.post("/api/data/ingest/{source_name}")
def ingest(source_name:str,start_date:str|None=None,end_date:str|None=None): return service.ingest(source_name,start_date=start_date,end_date=end_date)
@app.post("/api/data/ingest/all")
def ingest_all(): return service.ingest_all()
def records(metric:str|None=None,location_id:str|None=None,source:str|None=None,start:str|None=None,end:str|None=None,limit:int=200,offset:int=0): return store.query(metric=metric,location_id=location_id,source_name=source,start=start,end=end,limit=limit,offset=offset)
@app.get("/api/data/weather")
def weather(location_id:str|None=None,start:str|None=None,end:str|None=None,limit:int=200,offset:int=0): return records(location_id=location_id,start=start,end=end,limit=limit,offset=offset)
@app.get("/api/data/elevation")
def elevation(): return records(metric="elevation")
@app.get("/api/data/flood")
def flood(): return records(source="open_meteo_flood")
@app.get("/api/data/roads")
def roads(): return records(metric="road")
@app.get("/api/data/routes")
def routes(): return records(metric="route")
@app.get("/api/data/landslides")
def landslides(): return records(metric="landslide_event")
@app.get("/api/data/alerts")
def alerts(): return records(metric="official_alert")
@app.get("/api/data/quality")
def quality(): return [r for r in store.query(limit=1000) if r["quality_flags"] or r["freshness_status"]=="stale"]
@app.get("/api/data/templates/{dataset}",response_class=PlainTextResponse)
def template(dataset:str):
    try:return csv_template(dataset)
    except ValueError as exc: raise HTTPException(404,str(exc))
@app.post("/api/data/import/{dataset}")
async def import_data(dataset:str,file:UploadFile):
    if not file.filename or not file.filename.lower().endswith(".csv"): raise HTTPException(400,"Only UTF-8 CSV imports are supported; use the supplied template.")
    try:
        rows=parse_csv(dataset,await file.read()); written=store.save_records(normalized_import_records(dataset,rows,iso_utc(utcnow())))
        return {"dataset":dataset,"rows_received":len(rows),"records_written":written}
    except ValueError as exc: raise HTTPException(422,str(exc))


dashboard = Path(__file__).resolve().parents[2] / "dist"
if (dashboard / "index.html").is_file():
    app.mount("/", StaticFiles(directory=dashboard, html=True), name="dashboard")

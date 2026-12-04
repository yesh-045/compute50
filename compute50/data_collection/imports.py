from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Iterable

from .quality import iso_utc, validate_coordinates

IMPORT_SCHEMAS = {
 "inventory": ("inventory_record_id","location_id","item_id","quantity","unit","observed_at","received_at","source","verification_status"),
 "consumption": ("consumption_record_id","location_id","item_id","period_start","period_end","quantity_used","unit","source","verification_status"),
 "deliveries": ("delivery_id","origin_id","destination_id","item_id","quantity","unit","planned_departure","planned_eta","actual_departure","actual_arrival","status","source"),
 "vehicles": ("vehicle_id","payload_capacity_kg","current_availability","location_id","estimated_trip_duration","maintenance_status","last_updated_at"),
 "road_reports": ("report_id","route_id","status","reported_at","received_at","verified_at","source","verification_status","description","valid_until"),
}

def csv_template(dataset: str) -> str:
    if dataset not in IMPORT_SCHEMAS: raise ValueError("unknown import dataset")
    output=io.StringIO(); csv.writer(output).writerow(IMPORT_SCHEMAS[dataset]); return output.getvalue()

def parse_csv(dataset: str, content: bytes) -> list[dict]:
    if dataset not in IMPORT_SCHEMAS: raise ValueError("unknown import dataset")
    rows=list(csv.DictReader(io.StringIO(content.decode("utf-8-sig"))))
    missing=set(IMPORT_SCHEMAS[dataset])-set(rows[0] if rows else IMPORT_SCHEMAS[dataset])
    if missing: raise ValueError("missing columns: " + ", ".join(sorted(missing)))
    for index,row in enumerate(rows, start=2):
        if not any(row.values()): continue
        if dataset == "road_reports" and row.get("status") not in {"open","closed","unknown"}: raise ValueError(f"row {index}: status must be open, closed or unknown")
        for key in ("observed_at","received_at","period_start","period_end","planned_departure","planned_eta","actual_departure","actual_arrival","last_updated_at","reported_at","verified_at","valid_until"):
            if row.get(key): iso_utc(row[key])
        for key in ("quantity","quantity_used","payload_capacity_kg"):
            if row.get(key):
                if float(row[key]) < 0: raise ValueError(f"row {index}: {key} must be non-negative")
    return [row for row in rows if any(row.values())]

def normalized_import_records(dataset: str, rows: Iterable[dict], retrieved_at: str) -> list[dict]:
    records=[]
    for row in rows:
        identity=next(row[key] for key in IMPORT_SCHEMAS[dataset] if key.endswith("_id") and row.get(key))
        timestamp=next((row[key] for key in ("observed_at","reported_at","last_updated_at","period_end") if row.get(key)), None)
        value=next((float(row[key]) for key in ("quantity","quantity_used","payload_capacity_kg") if row.get(key)), None)
        classification="simulated" if row.get("verification_status","").lower()=="simulated" or row.get("source","").lower()=="synthetic" else "reported"
        records.append({"source_name":"authorised_logistics_import","source_url":None,"source_record_id":identity,"location_id":row.get("location_id") or row.get("destination_id"),"observed_at":timestamp,"received_at":row.get("received_at"),"retrieved_at":retrieved_at,"data_type":"logistics_report","classification":classification,"metric":dataset,"value":value,"unit":row.get("unit") or "kg","verification_status":row.get("verification_status", "unverified"),"quality_flags":[],"metadata":row})
    return records

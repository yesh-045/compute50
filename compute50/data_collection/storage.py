from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import closing
from pathlib import Path
from typing import Any, Iterable

from .quality import freshness_status, iso_utc, utcnow, validate_coordinates, validate_numeric


SCHEMA = """
CREATE TABLE IF NOT EXISTS raw_responses (
 id TEXT PRIMARY KEY, source_name TEXT NOT NULL, retrieved_at TEXT NOT NULL, request_url TEXT,
 payload_path TEXT, payload_json TEXT, content_type TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS records (
 record_id TEXT PRIMARY KEY, source_name TEXT NOT NULL, source_url TEXT, source_record_id TEXT,
 location_id TEXT, latitude REAL, longitude REAL, observed_at TEXT, valid_time TEXT, issued_at TEXT,
 retrieved_at TEXT NOT NULL, received_at TEXT, data_type TEXT NOT NULL, classification TEXT NOT NULL,
 metric TEXT NOT NULL, value REAL, unit TEXT, verification_status TEXT NOT NULL, quality_flags TEXT NOT NULL,
 raw_record_reference TEXT, metadata_json TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS ix_records_source_identity ON records(source_name, source_record_id, metric, valid_time, version);
CREATE INDEX IF NOT EXISTS ix_records_location_valid ON records(location_id, valid_time);
CREATE INDEX IF NOT EXISTS ix_records_source_retrieved ON records(source_name, retrieved_at);
CREATE TABLE IF NOT EXISTS ingestion_jobs (
 job_id TEXT PRIMARY KEY, source_name TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT,
 status TEXT NOT NULL, records_written INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE TABLE IF NOT EXISTS source_metadata (
 source_name TEXT PRIMARY KEY, description TEXT, source_url TEXT, authentication_required INTEGER NOT NULL,
 refresh_interval_minutes INTEGER, attribution_text TEXT, last_successful_fetch TEXT, last_error TEXT);
"""


class DataStore:
    def __init__(self, path: Path, raw_path: Path, thresholds: dict[str, int] | None = None):
        self.path, self.raw_path, self.thresholds = path, raw_path, thresholds or {}
        path.parent.mkdir(parents=True, exist_ok=True)
        raw_path.mkdir(parents=True, exist_ok=True)
        with closing(self._connection()) as conn:
            conn.executescript(SCHEMA)
            conn.commit()

    def _connection(self):
        return sqlite3.connect(self.path)

    def save_raw(self, source: str, payload: Any, request_url: str, error: str | None = None) -> str:
        raw_id, retrieved = str(uuid.uuid4()), iso_utc(utcnow())
        body = json.dumps(payload, default=str, ensure_ascii=False)
        file_path = self.raw_path / f"{source}-{raw_id}.json"
        file_path.write_text(body, encoding="utf-8")
        with closing(self._connection()) as conn:
            conn.execute("INSERT INTO raw_responses VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (raw_id, source, retrieved, request_url, str(file_path), body if len(body) < 100_000 else None,
                 "application/json", error))
            conn.commit()
        return raw_id

    def save_records(self, records: Iterable[dict[str, Any]]) -> int:
        count = 0
        with closing(self._connection()) as conn:
            for record in records:
                lat, lon = record.get("latitude"), record.get("longitude")
                if lat is not None and lon is not None: validate_coordinates(lat, lon)
                validate_numeric(record.get("value"), record.get("unit"))
                retrieved = iso_utc(record.get("retrieved_at") or utcnow())
                values = (record.get("record_id") or str(uuid.uuid4()), record["source_name"], record.get("source_url"),
                    record.get("source_record_id"), record.get("location_id"), lat, lon,
                    iso_utc(record.get("observed_at")), iso_utc(record.get("valid_time")), iso_utc(record.get("issued_at")),
                    retrieved, iso_utc(record.get("received_at")), record["data_type"], record["classification"],
                    record["metric"], record.get("value"), record.get("unit"), record.get("verification_status", "unverified"),
                    json.dumps(record.get("quality_flags", [])), record.get("raw_record_reference"),
                    json.dumps(record.get("metadata", {})), record.get("version", 1))
                # SQLite UNIQUE permits multiple NULLs, so source records without a
                # valid time need an explicit identity check as well.
                duplicate = conn.execute(
                    "SELECT 1 FROM records WHERE source_name=? AND source_record_id IS ? AND metric=? "
                    "AND valid_time IS ? AND version=? LIMIT 1",
                    (record["source_name"], record.get("source_record_id"), record["metric"],
                     iso_utc(record.get("valid_time")), record.get("version", 1)),
                ).fetchone()
                if duplicate:
                    continue
                conn.execute("INSERT OR IGNORE INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", values)
                count += conn.execute("SELECT changes()").fetchone()[0]
            conn.commit()
        return count

    def start_job(self, source: str) -> str:
        job_id = str(uuid.uuid4())
        with closing(self._connection()) as conn:
            conn.execute("INSERT INTO ingestion_jobs(job_id,source_name,started_at,status) VALUES(?,?,?,?)",
                         (job_id, source, iso_utc(utcnow()), "running"))
            conn.commit()
        return job_id

    def finish_job(self, job_id: str, source: str, written: int = 0, error: str | None = None) -> None:
        now, status = iso_utc(utcnow()), "failed" if error else "succeeded"
        with closing(self._connection()) as conn:
            conn.execute("UPDATE ingestion_jobs SET completed_at=?, status=?, records_written=?, error=? WHERE job_id=?",
                         (now, status, written, error, job_id))
            conn.execute("INSERT INTO source_metadata(source_name,last_successful_fetch,last_error,authentication_required) VALUES(?,?,?,0) "
                         "ON CONFLICT(source_name) DO UPDATE SET last_successful_fetch=excluded.last_successful_fetch,last_error=excluded.last_error",
                         (source, now if not error else None, error))
            conn.commit()

    def query(self, *, metric: str | None = None, location_id: str | None = None, source_name: str | None = None,
              start: str | None = None, end: str | None = None, limit: int = 200, offset: int = 0) -> list[dict]:
        clauses, args = ["1=1"], []
        for column, value in (("metric", metric), ("location_id", location_id), ("source_name", source_name)):
            if value: clauses.append(f"{column}=?"); args.append(value)
        if start: clauses.append("COALESCE(valid_time, observed_at) >= ?"); args.append(start)
        if end: clauses.append("COALESCE(valid_time, observed_at) <= ?"); args.append(end)
        args.extend([min(max(limit, 1), 1000), max(offset, 0)])
        with closing(self._connection()) as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute("SELECT * FROM records WHERE " + " AND ".join(clauses) +
                                " ORDER BY COALESCE(valid_time, observed_at, retrieved_at) DESC LIMIT ? OFFSET ?", args).fetchall()
        result = []
        for row in rows:
            item = dict(row); item["quality_flags"] = json.loads(item["quality_flags"]); item["metadata"] = json.loads(item.pop("metadata_json"))
            item["freshness_status"] = freshness_status(item["retrieved_at"], item["data_type"], self.thresholds); result.append(item)
        return result

    def status(self) -> dict:
        with closing(self._connection()) as conn:
            sources = conn.execute("SELECT source_name,last_successful_fetch,last_error FROM source_metadata ORDER BY source_name").fetchall()
            count = conn.execute("SELECT COUNT(*) FROM records").fetchone()[0]
        return {"record_count": count, "sources": [dict(zip(("source_name","last_successful_fetch","last_error"), r)) for r in sources]}

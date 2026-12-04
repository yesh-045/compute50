import json
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path

from compute50.data_collection.config import default_settings
from compute50.data_collection.connectors import OpenMeteoConnector, SourceError
from compute50.data_collection.imports import csv_template, normalized_import_records, parse_csv
from compute50.data_collection.quality import freshness_status, iso_utc, validate_coordinates
from compute50.data_collection.storage import DataStore


class FakeClient:
    def get(self, url, params):
        locations = params["latitude"].split(",")
        return ([{"latitude":float(lat),"longitude":float(lon),"hourly":{"time":["2026-01-01T00:00"],"precipitation":[1.0],"rain":[None]}} for lat,lon in zip(locations,params["longitude"].split(","))], "https://example.test")


class DataCollectionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.settings = default_settings(self.temp.name)
        self.store = DataStore(self.settings.database_path, self.settings.raw_data_path, self.settings.freshness_hours)
    def tearDown(self): self.temp.cleanup()
    def test_multi_location_forecast_mapping_and_missing_values(self):
        records, _, _ = OpenMeteoConnector(self.settings, FakeClient()).forecast()
        rain = [r for r in records if r["metric"] == "rain"]
        self.assertEqual(len(rain), 6); self.assertEqual({r["location_id"] for r in rain}, {x.location_id for x in self.settings.locations})
        self.assertIsNone(rain[0]["value"]); self.assertIn("missing_value", rain[0]["quality_flags"])
        self.assertEqual(next(r for r in records if r["metric"]=="precipitation")["classification"], "modelled_forecast")
    def test_storage_deduplicates_source_identity(self):
        row={"source_name":"x","source_record_id":"1","data_type":"forecast","classification":"modelled_forecast","metric":"rain","retrieved_at":datetime.now(UTC),"value":1,"unit":"mm"}
        self.assertEqual(self.store.save_records([row,row]), 1)
    def test_import_validation_and_simulated_separation(self):
        content=(csv_template("inventory") + "a,LOC_TAWANG,water,3,L,2026-01-01T00:00:00+00:00,,synthetic,simulated\n").encode()
        rows=parse_csv("inventory",content); records=normalized_import_records("inventory",rows,iso_utc(datetime.now(UTC)))
        self.assertEqual(records[0]["classification"],"simulated")
        with self.assertRaises(ValueError): validate_coordinates(100, 0)
    def test_timezone_and_staleness(self):
        with self.assertRaises(ValueError): iso_utc("2026-01-01T00:00:00")
        old=iso_utc(datetime.now(UTC)-timedelta(hours=8)); self.assertEqual(freshness_status(old,"forecast",{"forecast":6}),"stale")

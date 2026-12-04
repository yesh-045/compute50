import unittest

from compute50.forecasting import Inbound, Observation, forecast_outlook, prepare_inventory
from compute50.simulation import demo_scenarios


class ForecastPipelineTests(unittest.TestCase):
    def test_reconciles_verified_counts_and_counts_each_hourly_observation_once(self):
        usage = Observation("usage-22", 22, 5)
        prepared = prepare_inventory(
            "Post A", as_of=24,
            counts=(Observation("old", 10, 90), Observation("verified", 21, 55),
                    Observation("unverified", 24, 200, verified=False)),
            usage=(usage, usage, Observation("usage-copy", 22, 5),
                   Observation("usage-23", 23, 5), Observation("usage-24", 24, 5)),
        )
        self.assertEqual(prepared.post.stock, 40)
        self.assertEqual(prepared.count_age_hours, 3)
        self.assertEqual(prepared.observed_usage_since_count, 15)
        self.assertEqual(prepared.demand_source, "EWMA")
        self.assertEqual(prepared.issues, ())

    def test_fallback_reports_stale_and_missing_data(self):
        prepared = prepare_inventory(
            "Post A", as_of=24, counts=(Observation("stock", 0, 60),), usage=(), fallback_rate=5,
        )
        self.assertEqual(prepared.demand_source, "configured fallback")
        self.assertTrue(any("stale" in issue for issue in prepared.issues))
        self.assertTrue(any("missing since" in issue for issue in prepared.issues))
        outlook = forecast_outlook(demo_scenarios()["Baseline"], prepared)
        self.assertIsNone(outlook["mean_absolute_error"])
        self.assertEqual(outlook["scenarios"]["typical"]["first_shortage_hour"], 12)
        missing = prepare_inventory("Post A", as_of=24, counts=(), usage=())
        self.assertIsNone(missing.post)
        self.assertEqual(forecast_outlook(demo_scenarios()["Baseline"], missing)["scenarios"], {})

    def test_updates_recalculate_stock_and_use_only_current_confirmed_etas(self):
        snapshot = demo_scenarios()["Baseline"]
        original = (Observation("old-count", 0, 10),)
        shipment = Inbound("water-1", 0, 6, 10)
        initial = prepare_inventory("Post A", as_of=0, counts=original, usage=(),
                                    fallback_rate=5, inbound=(shipment,))
        revised = prepare_inventory(
            "Post A", as_of=2, counts=(*original, Observation("new-count", 2, 15)), usage=(),
            fallback_rate=5,
            inbound=(Inbound("water-1", 2, 7, 10), shipment, shipment,
                     Inbound("overdue", 0, 1, 99),
                     Inbound("cancelled", 0, 8, 99), Inbound("cancelled", 2, 8, 99, confirmed=False)),
        )
        self.assertEqual(initial.post.confirmed_arrivals, ((6, 10),))
        self.assertEqual(revised.post.confirmed_arrivals, ((5, 10),))
        self.assertTrue(any("overdue is past ETA" in issue for issue in revised.issues))
        outlook = forecast_outlook(snapshot, revised)
        self.assertEqual(outlook["horizon_hours"], 72)
        typical = outlook["scenarios"]["typical"]
        self.assertEqual(typical["shortage_windows"], [{"start": 3, "end": 5}, {"start": 7, "end": 72}])
        self.assertEqual(typical["unmet_litres"], 335)
        self.assertEqual(outlook["scenarios"]["surge"]["hourly_demand"], 8)
        self.assertEqual(outlook["scenarios"]["surge"]["first_shortage_hour"], 1)

    def test_invalid_units_future_observations_and_conflicts_are_rejected(self):
        cases = (
            (Observation("mass", 0, 1, unit="kg"),),
            (Observation("future", 1, 1),),
            (Observation("first", 0, 1), Observation("second", 0, 2)),
        )
        for counts in cases:
            with self.subTest(counts=counts), self.assertRaises(ValueError):
                prepare_inventory("Post A", as_of=0, counts=counts, usage=())

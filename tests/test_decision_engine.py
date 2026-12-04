import unittest
from dataclasses import replace

from compute50.__main__ import demo_report
from compute50.inventory import forecast_consumption, project_post, stockout_hour
from compute50.network import Road, Window, candidate_trips
from compute50.planning import optimize
from compute50.simulation import demo_scenarios, simulate


class DecisionEngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scenarios = demo_scenarios()
        cls.adverse = cls.scenarios["Road closure (hours 8-36)"]
        cls.report = demo_report()

    def test_same_water_prevents_the_routine_shortage(self):
        results = self.report["outcomes"]["Road closure (hours 8-36)"]
        self.assertEqual(results["Routine"]["unmet_litres"], 80)
        self.assertEqual(results["Routine"]["shortage_post_hours"], 16)
        self.assertEqual(results["Predictive"]["unmet_litres"], 0)
        self.assertEqual(results["Predictive"]["shortage_post_hours"], 0)
        self.assertEqual(results["A-first optimum"]["unmet_litres"], 80)
        schedules = self.report["plans"]
        for label in ("Routine", "Predictive"):
            self.assertEqual(sum(delivery["litres"] for delivery in schedules[label]), 300)
            self.assertFalse(results[label]["rejected"])
        self.assertEqual(
            [(entry["trip"]["destination"], entry["litres"], entry["trip"]["departure"],
              entry["trip"]["arrival"], entry["trip"]["returns"])
             for entry in schedules["Predictive"]],
            [("Post B", 120, 0, 4, 8), ("Post A", 180, 8, 10, 12)],
        )

    def test_both_legs_must_clear_the_closure(self):
        b_trips = [trip for trip in candidate_trips(self.adverse) if trip.destination == "Post B"]
        self.assertEqual([(trip.departure, trip.returns) for trip in b_trips],
                         [(0, 8), *((hour, hour + 8) for hour in range(36, 41))])

    def test_routing_can_take_a_later_outbound_path_with_a_safe_return(self):
        snapshot = replace(self.adverse, roads=(
            Road("direct-out", "Depot", "Post B", 1),
            Road("closed-return", "Post B", "Depot", 1, (Window(1, 3),)),
            Road("via-junction", "Depot", "Junction", 2),
            Road("junction-to-post", "Junction", "Post B", 1),
        ))
        trip = next(trip for trip in candidate_trips(snapshot) if trip.departure == 0)
        self.assertEqual((trip.arrival, trip.returns), (3, 4))
        self.assertEqual([leg.road for leg in trip.route],
                         ["via-junction", "junction-to-post", "closed-return"])

    def test_confirmed_arrivals_and_existing_vehicle_commitments(self):
        post = replace(self.adverse.posts[0], confirmed_arrivals=((12, 50), (12, 130)))
        truck = replace(self.adverse.vehicles[0], commitments=(Window(8, 12),))
        snapshot = replace(self.adverse, posts=(post, self.adverse.posts[1]), vehicles=(truck,))
        self.assertIsNone(stockout_hour(project_post(snapshot, post)))
        trips = candidate_trips(snapshot)
        self.assertFalse(any(trip.departure < 12 and trip.returns > 8 for trip in trips))
        plan = optimize(snapshot, trips)
        self.assertEqual([(entry.trip.destination, entry.litres) for entry in plan], [("Post B", 120)])
        self.assertEqual(simulate(snapshot, plan).unmet_litres, 0)

    def test_demand_surge_and_truck_failure_replay_the_same_plan(self):
        outcomes = self.report["outcomes"]
        self.assertEqual(outcomes["Demand surge (+60%)"]["Predictive"]["unmet_litres"], 288)
        failure = outcomes["Truck unavailable"]["Predictive"]
        self.assertEqual(failure["unmet_litres"], 300)
        self.assertEqual(len(failure["rejected"]), 2)
        snapshot = self.scenarios["Truck unavailable"]
        self.assertEqual(optimize(snapshot, candidate_trips(snapshot)), ())

    def test_ewma_and_forecast_error(self):
        forecast = forecast_consumption((5, 10, 10))
        self.assertEqual(forecast.hourly_demand, 8)
        self.assertEqual(forecast.mean_absolute_error, 4)

    def test_forecast_pipeline_feeds_the_dispatch_snapshot(self):
        outlook = self.report["forecast_outlook"]["Post B"]
        self.assertEqual(outlook["as_of_opening_stock_litres"], 120)
        self.assertEqual(outlook["observed_usage_since_count"], 10)
        self.assertEqual(outlook["count_age_hours"], 2)
        self.assertEqual(outlook["scenarios"]["typical"]["first_shortage_hour"], 24)
        self.assertEqual(outlook["scenarios"]["surge"]["first_shortage_hour"], 15)
        self.assertEqual(outlook["next_feasible_arrival_hour"], 4)

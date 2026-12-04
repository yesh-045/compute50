import unittest

from fastapi import HTTPException
from pydantic import ValidationError

from compute50.desk import ITEMS, STOCK, plan_desk
from compute50.desk_api import PlanningRequest, desk


class DispatchDeskTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scenario = "Forecast closure"
        cls.plan = desk(PlanningRequest(scenario=cls.scenario, hour=0))
        cls.foothill = next(load for load in cls.plan["optimized"] if load["post"] == 0)

    def test_dashboard_reads_one_feasible_shared_fleet_plan(self):
        self.assertEqual(len(self.plan["lines"]), 9)
        self.assertEqual(self.plan["nextArrival"], [8, 10, 12])
        self.assertEqual(self.foothill["arrival"], 8)
        self.assertEqual(self.foothill["returns"], 16)
        self.assertGreater(len(self.foothill["quantities"]), 1)
        for variant in ("optimized", "routine"):
            loads = self.plan[variant]
            self.assertTrue(all(sum(load["quantities"].values()) <= 180 for load in loads))
            for item in ITEMS:
                self.assertLessEqual(sum(load["quantities"].get(item, 0) for load in loads), STOCK[item])
            for truck in ("Truck 01", "Truck 02"):
                schedule = sorted((load["departure"], load["returns"]) for load in loads if load["vehicle"] == truck)
                self.assertTrue(all(previous[1] <= following[0] for previous, following in zip(schedule, schedule[1:])))
        self.assertLess(self.plan["lines"]["0:0"]["optimized"]["hours"], self.plan["lines"]["0:0"]["routine"]["hours"])

    def test_booking_counts_stock_and_keeps_the_truck_busy_after_delivery(self):
        load = self.foothill
        approved = {"id": load["id"], "quantities": load["quantities"]}
        updated = desk(PlanningRequest(scenario=self.scenario, hour=load["arrival"] + 1, bookings=[approved]))
        self.assertEqual(updated["available"], 1)
        self.assertEqual(updated["lines"]["0:0"]["committed"]["arrival"], load["arrival"])
        for item, quantity in load["quantities"].items():
            self.assertEqual(updated["depotStock"][item], STOCK[item] - quantity)
        for candidate in (*updated["optimized"], *updated["routine"]):
            if candidate["vehicle"] == load["vehicle"]:
                self.assertGreaterEqual(candidate["departure"], load["returns"])
        with self.assertRaises(HTTPException) as error:
            desk(PlanningRequest(scenario=self.scenario, hour=0, bookings=[approved, approved]))
        self.assertEqual(error.exception.status_code, 422)

    def test_scenarios_use_different_demand_and_report_freshness(self):
        late = plan_desk("Late field report", 72)
        surge = plan_desk("Demand surge", 72)
        self.assertTrue(late["lines"]["1:1"]["committed"]["stale"])
        self.assertFalse(late["lines"]["0:1"]["committed"]["stale"])
        self.assertEqual(surge["lines"]["0:1"]["committed"]["rate"], 3)
        self.assertEqual(surge["optimized"], [])
        with self.assertRaises(ValidationError):
            PlanningRequest(scenario=self.scenario, hour=73)

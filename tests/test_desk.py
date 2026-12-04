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
        late = plan_desk("Late field report", 0)
        surge = plan_desk("Demand surge", 72)
        self.assertTrue(late["lines"]["1:1"]["committed"]["stale"])
        self.assertFalse(late["lines"]["0:1"]["committed"]["stale"])
        self.assertEqual(surge["lines"]["0:1"]["committed"]["rate"], 3)
        self.assertEqual(surge["optimized"], [])
        with self.assertRaises(ValidationError):
            PlanningRequest(scenario=self.scenario, hour=73)

    def test_verified_supply_updates_change_the_hourly_projection(self):
        fields = {"target": "Valley Post", "item": "water", "source": "Simulation field team"}
        reports = [
            {**fields, "kind": "stock", "hour": 3, "tenths": 150, "evidence": "verified"},
            {**fields, "kind": "demand", "hour": 4, "tenths": 50, "evidence": "forecast"},
            {**fields, "kind": "inbound", "hour": 5, "tenths": 200, "evidence": "verified"},
            {**fields, "kind": "stock", "hour": 5, "tenths": 900, "evidence": "unverified"},
        ]
        result = desk(PlanningRequest(scenario="Late field report", hour=5, reports=reports + [reports[2]]))
        water = result["lines"]["1:1"]["committed"]
        self.assertEqual(water["values"][3:6], [15, 13, 28])
        self.assertEqual(water["rates"][3:6], [2, 5, 5])
        self.assertEqual(water["arrival"], 5)
        self.assertEqual(water["countAgeHours"], 2)
        self.assertFalse(water["stale"])

    def test_road_restrictions_hold_approved_loads_and_reopening_restores_access(self):
        trip = self.foothill
        booking = {"id": trip["id"], "quantities": trip["quantities"]}
        later = next(load for load in self.plan["optimized"] if load["departure"] >= trip["returns"]
                     and load["vehicle"] == trip["vehicle"])
        later_booking = {"id": later["id"], "quantities": later["quantities"]}
        fields = {"target": "Foothill Post", "source": "Simulation road team", "evidence": "verified"}
        closure = {**fields, "kind": "closed", "hour": 7, "until": 72}
        closed = desk(PlanningRequest(scenario=self.scenario, hour=8, bookings=[booking, later_booking],
                                      reports=[closure]))
        self.assertIsNone(closed["nextArrival"][0])
        self.assertIsNone(closed["lines"]["0:0"]["committed"]["arrival"])
        self.assertTrue(closed["bookingIssues"][trip["id"]]["arrivalAtRisk"])
        self.assertTrue(closed["bookingIssues"][later["id"]]["arrivalAtRisk"])
        self.assertFalse(any(load["vehicle"] == trip["vehicle"] for load in closed["optimized"]))
        reopened = desk(PlanningRequest(scenario=self.scenario, hour=8, reports=[closure,
            {**fields, "kind": "open", "hour": 20}]))
        self.assertEqual(reopened["roadWindows"][0], [{"start": 7, "end": 20}])
        self.assertEqual(reopened["nextArrival"][0], 22)

    def test_unverified_road_reports_do_not_block_dispatch_but_fleet_outages_do(self):
        result = desk(PlanningRequest(scenario="Normal", hour=0, reports=[
            {"kind": "closed", "target": "Foothill Post", "hour": 0, "evidence": "unverified", "source": "Radio"},
            {"kind": "unavailable", "target": "Truck 02", "hour": 0, "evidence": "verified", "source": "Depot"},
        ]))
        self.assertEqual(result["roadWindows"][0], [])
        self.assertEqual(result["available"], 1)
        self.assertTrue(all(load["vehicle"] == "Truck 01" for load in result["optimized"]))

    def test_surge_protection_improves_peak_demand_coverage_with_one_shared_plan(self):
        protected = desk(PlanningRequest(scenario=self.scenario, hour=0, protect_surge=True))
        self.assertTrue(protected["protectedSurge"])
        self.assertLess(sum(line["optimizedSurge"]["unmet"] for line in protected["lines"].values()),
                        sum(line["optimizedSurge"]["unmet"] for line in self.plan["lines"].values()))

    def test_driver_receipt_replaces_planned_quantity_and_return_releases_truck(self):
        trip = self.foothill
        manifest = {"id": trip["id"], "quantities": trip["quantities"]}
        progress = {"departed": trip["departure"]}
        awaiting = desk(PlanningRequest(scenario=self.scenario, hour=trip["arrival"],
                                        bookings=[{**manifest, "progress": progress}]))
        self.assertTrue(awaiting["bookingIssues"][trip["id"]]["arrivalAtRisk"])
        self.assertIsNone(awaiting["lines"]["0:0"]["committed"]["arrival"])

        received = {**trip["quantities"], "rations": trip["quantities"]["rations"] - 1}
        progress.update(delivered=trip["arrival"] + 1, received=received)
        delivery = desk(PlanningRequest(scenario=self.scenario, hour=trip["returns"],
                                        bookings=[{**manifest, "progress": progress}]))
        self.assertEqual(delivery["lines"]["0:0"]["committed"]["arrival"], trip["arrival"] + 1)
        self.assertEqual(delivery["lines"]["0:0"]["committed"]["quantity"], received["rations"])
        self.assertEqual(delivery["available"], 1)

        progress["returned"] = trip["returns"] + 1
        returned = desk(PlanningRequest(scenario=self.scenario, hour=trip["returns"] + 1,
                                        bookings=[{**manifest, "progress": progress}]))
        self.assertEqual(returned["available"], 2)
        self.assertNotIn(trip["id"], returned["bookingIssues"])

    def test_invalid_driver_receipt_is_rejected(self):
        trip = self.foothill
        received = {**trip["quantities"], "rations": trip["quantities"]["rations"] + 1}
        booking = {"id": trip["id"], "quantities": trip["quantities"], "progress": {
            "departed": trip["departure"], "delivered": trip["arrival"], "received": received,
        }}
        with self.assertRaises(HTTPException) as error:
            desk(PlanningRequest(scenario=self.scenario, hour=trip["arrival"], bookings=[booking]))
        self.assertEqual(error.exception.status_code, 422)

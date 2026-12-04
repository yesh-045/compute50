import argparse
import json
from dataclasses import asdict
from pathlib import Path

from .forecasting import forecast_outlook
from .inventory import forecast_consumption, project_post, stockout_hour
from .network import Delivery, Snapshot, Trip, candidate_trips
from .planning import optimize, routine_plan
from .simulation import demo_inventory, demo_scenarios, simulate
from .snapshot_io import load_snapshot


def earliest_arrivals(trips: tuple[Trip, ...]) -> dict[str, int]:
    arrivals = {}
    for trip in trips:
        arrivals[trip.destination] = min(trip.arrival, arrivals.get(trip.destination, trip.arrival))
    return arrivals


def summarize_plan(snapshot: Snapshot, plan: tuple[Delivery, ...]) -> dict:
    result = simulate(snapshot, plan)
    return {
        **asdict(result),
        "unmet_litres": result.unmet_litres,
        "shortage_post_hours": result.shortage_post_hours,
    }


def snapshot_report(snapshot: Snapshot) -> dict:
    candidates = candidate_trips(snapshot)
    arrivals = earliest_arrivals(candidates)
    plans = {"Routine": routine_plan(snapshot, candidates), "Predictive": optimize(snapshot, candidates)}
    return {
        "horizon_hours": snapshot.horizon,
        "next_feasible_arrival_hours": {post.name: arrivals.get(post.name) for post in snapshot.posts},
        "plans": {label: [asdict(delivery) for delivery in plan] for label, plan in plans.items()},
        "outcomes": {label: summarize_plan(snapshot, plan) for label, plan in plans.items()},
    }


def demo_report() -> dict:
    inventory = demo_inventory()
    scenarios = demo_scenarios(inventory)
    adverse = scenarios["Road closure (hours 8-36)"]
    candidates = candidate_trips(adverse)
    routine = routine_plan(adverse, candidates)
    predictive = optimize(adverse, candidates)
    counterfactual = optimize(adverse, candidates, first_post=routine[0].trip.destination)
    plans = {"Routine": routine, "Predictive": predictive, "A-first optimum": counterfactual}
    forecasts = {}
    for post in adverse.posts:
        projection = project_post(adverse, post)
        forecasts[post.name] = {
            **asdict(forecast_consumption(post.consumption)),
            "stockout_hour": stockout_hour(projection),
            "requested_litres": sum(hour.unmet_demand for hour in projection),
        }
    outlooks = {}
    arrivals = earliest_arrivals(candidates)
    for prepared in inventory:
        outlooks[prepared.destination] = forecast_outlook(adverse, prepared)
        outlooks[prepared.destination]["next_feasible_arrival_hour"] = arrivals.get(prepared.destination)
    outcomes = {}
    for name, snapshot in scenarios.items():
        outcomes[name] = {}
        for label, plan in plans.items():
            outcomes[name][label] = summarize_plan(snapshot, plan)

    adverse_results = outcomes["Road closure (hours 8-36)"]
    impact = {
        "litres_saved_vs_routine": (adverse_results["Routine"]["unmet_litres"]
                                   - adverse_results["Predictive"]["unmet_litres"]),
        "litres_saved_vs_a_first": (adverse_results["A-first optimum"]["unmet_litres"]
                                   - adverse_results["Predictive"]["unmet_litres"]),
    }
    routine_arrivals = {entry.trip.destination: entry.trip.arrival for entry in routine}
    road_by_name = {road.name: road for road in adverse.roads}
    recommendations = []
    for delivery in predictive:
        trip = delivery.trip
        stockout = forecasts[trip.destination]["stockout_hour"]
        windows = {window for leg in trip.route for window in road_by_name[leg.road].closures}
        explanation = f"Delivery arrives at hour {trip.arrival}, before stockout at hour {stockout}."
        closure = min((window.start for window in windows if window.start >= trip.returns),
                      default=None)
        if closure is not None:
            explanation += (f" {trip.vehicle} returns at hour {trip.returns}. The road closes"
                            f" at hour {closure}. Routine delivery would arrive at hour"
                            f" {routine_arrivals[trip.destination]}.")
        recommendations.append({
            "destination": trip.destination,
            "item": "Drinking water",
            "litres": delivery.litres,
            "dispatch_hour": trip.departure,
            "arrival_hour": trip.arrival,
            "return_hour": trip.returns,
            "vehicle": trip.vehicle,
            "route": [trip.route[0].source, *(leg.destination for leg in trip.route)],
            "why": explanation,
        })

    return {
        "horizon_hours": adverse.horizon,
        "forecasts": forecasts,
        "forecast_outlook": outlooks,
        "plans": {label: [asdict(delivery) for delivery in plan] for label, plan in plans.items()},
        "outcomes": outcomes,
        "impact": impact,
        "recommendations": recommendations,
    }


def print_plans(plans: dict, outcomes: dict):
    for label, plan in plans.items():
        result = outcomes[label]
        print(f"\n{label} | {result['unmet_litres']} L unmet across "
              f"{result['shortage_post_hours']} post-hours")
        for delivery in plan:
            trip = delivery["trip"]
            print(f"  {trip['destination']} | {delivery['litres']} L | {trip['vehicle']} | "
                  f"depart {trip['departure']:02d}h, arrive {trip['arrival']:02d}h, "
                  f"return {trip['returns']:02d}h")


def main():
    parser = argparse.ArgumentParser(description="Plan deliveries for a water supply network.")
    parser.add_argument("--snapshot", type=Path, help="Plan from a JSON snapshot instead of the demo.")
    parser.add_argument("--json", action="store_true", help="Emit schedules and results as JSON.")
    args = parser.parse_args()
    if args.snapshot is None:
        report = demo_report()
    else:
        try:
            snapshot = load_snapshot(args.snapshot)
        except ValueError as error:
            parser.error(str(error))
        report = snapshot_report(snapshot)
    if args.json:
        print(json.dumps(report, indent=2))
        return

    if args.snapshot is not None:
        print(f"Compute50 | {report['horizon_hours']}-hour water delivery plan")
        for post, hour in report["next_feasible_arrival_hours"].items():
            arrival = "no feasible round trip" if hour is None else f"earliest feasible arrival {hour}h"
            print(f"  {post} | {arrival}")
        print_plans(report["plans"], report["outcomes"])
        for post in report["outcomes"]["Predictive"]["posts"]:
            if post["unmet_litres"]:
                print(f"  {post['destination']} | {post['unmet_litres']} L unmet | "
                      f"first shortage at {post['first_shortage_hour']}h")
        return

    print(f"Compute50 | {report['horizon_hours']}-hour synthetic water delivery simulation")
    print("\n72-hour forecasts before adding new dispatches")
    for post, outlook in report["forecast_outlook"].items():
        typical = outlook["scenarios"]["typical"]
        surge = outlook["scenarios"]["surge"]
        print(f"  {post} | count age {outlook['count_age_hours']}h | "
              f"first shortage at {typical['first_shortage_hour']}h typical, "
              f"{surge['first_shortage_hour']}h surge | "
              f"earliest feasible arrival {outlook['next_feasible_arrival_hour']}h")
    print("\nRoad closure from hour 8 to 36")
    print_plans(report["plans"], report["outcomes"]["Road closure (hours 8-36)"])

    print("\nRecommendations")
    for recommendation in report["recommendations"]:
        print(f"  {recommendation['destination']}. {recommendation['why']}")
    print(f"  Serving Post A first still leaves {report['impact']['litres_saved_vs_a_first']} L "
          "more unmet demand after reoptimizing timing and quantities.")

    print("\nFixed-plan scenario replay (unmet litres)")
    print(f"  {'Scenario':<28} {'Routine':>8} {'Predictive':>10}")
    for scenario, results in report["outcomes"].items():
        print(f"  {scenario:<28} {results['Routine']['unmet_litres']:>8} "
              f"{results['Predictive']['unmet_litres']:>10}")


if __name__ == "__main__":
    main()

import argparse
import json
from dataclasses import asdict

from .forecasting import forecast_outlook
from .inventory import forecast_consumption, project_post, stockout_hour
from .network import candidate_trips
from .planning import optimize, routine_plan
from .simulation import demo_inventory, demo_scenarios, simulate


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
    for prepared in inventory:
        outlooks[prepared.destination] = forecast_outlook(adverse, prepared)
        outlooks[prepared.destination]["next_feasible_arrival_hour"] = min(
            (trip.arrival for trip in candidates if trip.destination == prepared.destination),
            default=None,
        )
    outcomes = {}
    for name, snapshot in scenarios.items():
        outcomes[name] = {}
        for label, plan in plans.items():
            result = simulate(snapshot, plan)
            outcomes[name][label] = {
                **asdict(result),
                "unmet_litres": result.unmet_litres,
                "shortage_post_hours": result.shortage_post_hours,
            }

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


def main():
    parser = argparse.ArgumentParser(description="Run the Compute50 two-post simulation.")
    parser.add_argument("--json", action="store_true", help="Emit schedules and results as JSON.")
    args = parser.parse_args()
    report = demo_report()
    if args.json:
        print(json.dumps(report, indent=2))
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
    for label in ("Routine", "Predictive", "A-first optimum"):
        result = report["outcomes"]["Road closure (hours 8-36)"][label]
        print(f"\n{label} | {result['unmet_litres']} L unmet across "
              f"{result['shortage_post_hours']} post-hours")
        for delivery in report["plans"][label]:
            trip = delivery["trip"]
            print(f"  {trip['destination']} | {delivery['litres']} L | {trip['vehicle']} | "
                  f"depart {trip['departure']:02d}h, arrive {trip['arrival']:02d}h, "
                  f"return {trip['returns']:02d}h")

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

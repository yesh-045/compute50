from collections import defaultdict

from ortools.sat.python import cp_model

from .inventory import confirmed_arrivals, hourly_demand, project_post, stockout_hour
from .network import Delivery, Snapshot, Trip, candidate_trips


def routine_plan(snapshot: Snapshot, trips: tuple[Trip, ...]) -> tuple[Delivery, ...]:
    """Serve the earliest expected stockout first, at the next feasible dispatch."""
    ranked_posts = []
    for post in snapshot.posts:
        projection = project_post(snapshot, post)
        first_shortage = stockout_hour(projection)
        if first_shortage is not None:
            litres = sum(entry.unmet_demand for entry in projection)
            ranked_posts.append((first_shortage, post.name, litres))

    remaining = snapshot.depot_stock
    next_departure = 0
    next_available: dict[str, int] = {}
    deliveries = []
    for _, post, requested in sorted(ranked_posts):
        while requested > 0 and remaining > 0:
            trip = min(
                (trip for trip in trips
                 if trip.destination == post and trip.departure >= next_departure
                 and trip.departure >= next_available.get(trip.vehicle, 0)),
                key=lambda trip: (trip.departure, trip.arrival, trip.returns, trip.vehicle),
                default=None,
            )
            if trip is None:
                break
            litres = min(requested, remaining, trip.capacity)
            deliveries.append(Delivery(trip, litres))
            requested -= litres
            remaining -= litres
            next_departure = trip.departure
            next_available[trip.vehicle] = trip.returns
    return tuple(deliveries)


def optimize(snapshot: Snapshot, trips: tuple[Trip, ...], *,
             first_post: str | None = None) -> tuple[Delivery, ...]:
    model = cp_model.CpModel()
    selected = []
    quantities = []
    vehicle_intervals = defaultdict(list)
    scheduled_arrivals = defaultdict(list)

    for index, trip in enumerate(trips):
        active = model.new_bool_var(f"trip_{index}")
        litres = model.new_int_var(0, trip.capacity, f"quantity_{index}")
        model.add(litres <= trip.capacity * active)
        model.add(litres >= active)
        duration = trip.returns - trip.departure
        interval = model.new_optional_fixed_size_interval_var(
            trip.departure, duration, active, f"vehicle_use_{index}"
        )
        vehicle_intervals[trip.vehicle].append(interval)
        scheduled_arrivals[trip.destination, trip.arrival].append(litres)
        selected.append(active)
        quantities.append(litres)

    for intervals in vehicle_intervals.values():
        model.add_no_overlap(intervals)
    model.add(sum(quantities) <= snapshot.depot_stock)

    if first_post is not None:
        # Unselected trips get a sentinel time after every feasible departure.
        dispatches = [
            snapshot.horizon - (snapshot.horizon - trip.departure) * active
            for trip, active in zip(trips, selected, strict=True)
            if trip.destination == first_post
        ]
        if not dispatches:
            raise ValueError(f"No feasible trip to {first_post} for the counterfactual.")
        first_dispatch = model.new_int_var(0, snapshot.horizon - 1, "first_dispatch")
        model.add_min_equality(first_dispatch, dispatches)
        for trip, active in zip(trips, selected, strict=True):
            if trip.destination != first_post:
                model.add(first_dispatch < trip.departure).only_enforce_if(active)

    shortages = []
    for post in snapshot.posts:
        demand = hourly_demand(post, snapshot)
        confirmed = confirmed_arrivals(post)
        stock_limit = post.stock + snapshot.depot_stock + sum(confirmed.values())
        stock = post.stock
        for hour in range(snapshot.horizon):
            available = stock + confirmed[hour] + sum(scheduled_arrivals[post.name, hour])
            remaining = model.new_int_var(0, stock_limit, f"stock_{post.name}_{hour}")
            unmet = model.new_int_var(0, demand, f"shortage_{post.name}_{hour}")
            model.add_max_equality(unmet, [0, demand - available])
            model.add(remaining == available - demand + unmet)
            shortages.append(unmet)
            stock = remaining

    vehicle_hours = sum(
        (trip.returns - trip.departure) * active
        for trip, active in zip(trips, selected, strict=True)
    )
    dispatch_hours = sum(
        trip.departure * active for trip, active in zip(trips, selected, strict=True)
    )
    solver = cp_model.CpSolver()
    solver.parameters.num_workers = 1
    objectives = (sum(shortages), vehicle_hours, sum(selected), dispatch_hours, sum(quantities))
    for objective in objectives:
        model.minimize(objective)
        status = solver.solve(model)
        if status != cp_model.OPTIMAL:
            raise RuntimeError(f"CP-SAT did not find a proven optimum: {solver.status_name(status)}")
        model.add(objective == solver.value(objective))

    deliveries = [
        Delivery(trip, solver.value(litres))
        for trip, litres in zip(trips, quantities, strict=True)
        if solver.value(litres) > 0
    ]
    return tuple(sorted(deliveries, key=lambda delivery: delivery.trip.departure))

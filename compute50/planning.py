from collections import defaultdict
from dataclasses import dataclass

from ortools.sat.python import cp_model

from .inventory import confirmed_arrivals, hourly_demand, project_post, stockout_hour
from .network import Delivery, Post, Snapshot, Trip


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


@dataclass(frozen=True)
class SupplyLine:
    destination: str
    item: str
    inventory: Post
    counts: tuple[tuple[int, int], ...] = ()
    rate_changes: tuple[tuple[int, int], ...] = ()

    def demand_by_hour(self, snapshot: Snapshot) -> tuple[int, ...]:
        rate = hourly_demand(self.inventory, snapshot)
        changes = dict(self.rate_changes)
        rates = []
        for hour in range(snapshot.horizon):
            if hour in changes:
                rate = (changes[hour] * snapshot.demand_percent + 50) // 100
            rates.append(rate)
        return tuple(rates)


@dataclass(frozen=True)
class Load:
    trip: Trip
    quantities: tuple[tuple[str, int], ...]


def optimize_loads(snapshot: Snapshot, trips: tuple[Trip, ...], lines: tuple[SupplyLine, ...],
                   depot_stock: dict[str, int], *, first_post: str | None = None,
                   payload_per_unit: int = 1) -> tuple[Load, ...]:
    model = cp_model.CpModel()
    selected = []
    quantities = []
    depot_allocations = defaultdict(list)
    by_destination = defaultdict(list)
    for line in lines:
        by_destination[line.destination].append(line)
    vehicle_intervals = defaultdict(list)
    scheduled_arrivals = defaultdict(list)

    for index, trip in enumerate(trips):
        active = model.new_bool_var(f"trip_{index}")
        manifest = {}
        for line in by_destination[trip.destination]:
            item = line.item
            quantity = model.new_int_var(0, min(trip.capacity // payload_per_unit,
                                                depot_stock[item]), f"quantity_{index}_{item}")
            manifest[item] = quantity
            depot_allocations[item].append(quantity)
            scheduled_arrivals[trip.destination, item, trip.arrival].append(quantity)
        payload = sum(manifest.values())
        model.add(payload * payload_per_unit <= trip.capacity * active)
        model.add(payload >= active)
        duration = trip.returns - trip.departure
        interval = model.new_optional_fixed_size_interval_var(
            trip.departure, duration, active, f"vehicle_use_{index}"
        )
        vehicle_intervals[trip.vehicle].append(interval)
        selected.append(active)
        quantities.append(manifest)

    for intervals in vehicle_intervals.values():
        model.add_no_overlap(intervals)
    for item, allocations in depot_allocations.items():
        model.add(sum(allocations) <= depot_stock[item])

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
    for line in lines:
        post = line.inventory
        key = (line.destination, line.item)
        confirmed = confirmed_arrivals(post)
        counts = dict(line.counts)
        stock_limit = (max((post.stock, *counts.values())) + depot_stock[line.item] * payload_per_unit
                       + sum(confirmed.values()))
        stock = post.stock
        for hour, demand in enumerate(line.demand_by_hour(snapshot)):
            available = counts.get(hour, stock) + confirmed[hour] + payload_per_unit * sum(scheduled_arrivals[*key, hour])
            remaining = model.new_int_var(0, stock_limit, f"stock_{*key, hour}")
            unmet = model.new_int_var(0, demand, f"shortage_{*key, hour}")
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
    units = sum(quantity for manifest in quantities for quantity in manifest.values())
    objectives = (sum(shortages), vehicle_hours, sum(selected), dispatch_hours, units)
    for objective in objectives:
        model.minimize(objective)
        status = solver.solve(model)
        if status != cp_model.OPTIMAL:
            raise RuntimeError(f"CP-SAT did not find a proven optimum: {solver.status_name(status)}")
        model.add(objective == solver.value(objective))

    loads = []
    for trip, manifest in zip(trips, quantities, strict=True):
        loaded = tuple((item, solver.value(quantity)) for item, quantity in manifest.items()
                       if solver.value(quantity) > 0)
        if loaded:
            loads.append(Load(trip, loaded))
    return tuple(sorted(loads, key=lambda load: (load.trip.departure, load.trip.vehicle)))


def optimize(snapshot: Snapshot, trips: tuple[Trip, ...], *,
             first_post: str | None = None) -> tuple[Delivery, ...]:
    lines = tuple(SupplyLine(post.name, "water", post) for post in snapshot.posts)
    loads = optimize_loads(snapshot, trips, lines, {"water": snapshot.depot_stock},
                           first_post=first_post)
    return tuple(Delivery(load.trip, load.quantities[0][1]) for load in loads)

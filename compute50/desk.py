"""Planning inputs and projections for the Monsoon Ready simulation."""

from collections import Counter
from dataclasses import replace
from functools import lru_cache

from .forecasting import Observation, prepare_inventory
from .inventory import confirmed_arrivals, hourly_demand, project_inventory
from .network import Post, Road, Snapshot, Trip, Vehicle, Window, candidate_trips
from .planning import Load, SupplyLine, optimize_loads

HORIZON = 72
SCALE = 10  # Project tenths of a unit while shipping whole litres and kits.
POSTS = ("Foothill Post", "Valley Post", "Ridge Post")
ITEMS = ("rations", "water", "hygiene")
SCENARIOS = ("Normal", "Forecast closure", "Demand surge", "Late field report")
STOCK = dict(zip(ITEMS, (144, 300, 72), strict=True))
VEHICLES = (Vehicle("Truck 01", 180 * SCALE), Vehicle("Truck 02", 180 * SCALE))
Bookings = tuple[tuple[str, tuple[tuple[str, int], ...]], ...]


@lru_cache(maxsize=len(SCENARIOS))
def _inputs(scenario: str):
    roads = []
    lines = []
    stale = set()
    for p, post in enumerate(POSTS):
        approach = f"{post} approach"
        closure = (Window(12, 60),) if scenario == "Forecast closure" and p == 0 else ()
        roads.extend((
            Road(f"{post} corridor outbound", "Depot", approach, 6 + 2 * p),
            Road(f"{post} access outbound", approach, post, 2, closure),
            Road(f"{post} access return", post, approach, 2, closure),
            Road(f"{post} corridor return", approach, "Depot", 6 + 2 * p),
        ))
        age = 16 if scenario == "Late field report" and p == 1 else 2
        for item, stock, rate in zip(ITEMS, (24, 80, 28), (10, 20, 4), strict=True):
            prepared = prepare_inventory(
                post, as_of=0,
                counts=(Observation("count", -age, (stock + 11 * p) * SCALE + age * rate),),
                usage=tuple(Observation(str(hour), hour, rate) for hour in range(-23, 1)),
            )
            if prepared.post is None:
                raise ValueError(f"The simulation needs an opening stock and demand rate for {post}.")
            lines.append(SupplyLine(post, item, prepared.post))
            if prepared.issues:
                stale.add(post)

    network = Snapshot(HORIZON + 24, "Depot", sum(STOCK.values()) * SCALE,
                       tuple(Post(name, 0, (0,)) for name in POSTS), VEHICLES, tuple(roads))
    trips = tuple(trip for trip in candidate_trips(network) if trip.arrival < HORIZON)
    snapshot = replace(network, horizon=HORIZON, demand_percent=150 if scenario == "Demand surge" else 100)
    return snapshot, tuple(lines), stale, trips


def _trip_id(trip: Trip) -> str:
    return f"{trip.vehicle}/{trip.destination}/{trip.departure}"


def _manifest(load: Load) -> dict:
    trip = load.trip
    return {"id": _trip_id(trip), "vehicle": trip.vehicle, "post": POSTS.index(trip.destination),
            "departure": trip.departure, "arrival": trip.arrival, "returns": trip.returns,
            "quantities": dict(load.quantities)}


def _resource_state(trips: tuple[Trip, ...], bookings: Bookings):
    by_id = {_trip_id(trip): trip for trip in trips}
    stock = STOCK.copy()
    busy: dict[str, list[Window]] = {truck.name: [] for truck in VEHICLES}
    loads = []
    for trip_id, quantities in bookings:
        trip = by_id.get(trip_id)
        if trip is None or not quantities:
            raise ValueError("An approved shipment is unavailable in this scenario.")
        if (sum(amount for _, amount in quantities) * SCALE > trip.capacity
                or any(amount <= 0 or amount > stock.get(item, 0) for item, amount in quantities)
                or any(window.overlaps(trip.departure, trip.returns) for window in busy[trip.vehicle])):
            raise ValueError("Approved shipments exceed depot stock, payload, or truck availability.")
        busy[trip.vehicle].append(Window(trip.departure, trip.returns))
        for item, amount in quantities:
            stock[item] -= amount
        loads.append(Load(trip, quantities))
    return stock, busy, tuple(loads)


def _routine(trips: tuple[Trip, ...], stock: dict[str, int],
             booked: tuple[Load, ...]) -> tuple[Load, ...]:
    """Book the routine run in post order at the first safe slot after its usual start."""
    remaining = stock.copy()
    busy: dict[str, list[Window]] = {truck.name: [] for truck in VEHICLES}
    planned = []
    for p, post in enumerate(POSTS):
        trip = min((trip for trip in trips if trip.destination == post and trip.departure >= 12 + p * 2
                    and not any(window.overlaps(trip.departure, trip.returns) for window in busy[trip.vehicle])),
                   key=lambda trip: (trip.departure, trip.returns, trip.vehicle), default=None)
        if trip is None:
            continue
        quantities = []
        capacity = trip.capacity // SCALE
        for item, standard in zip(ITEMS, (48, 100, 24), strict=True):
            if any(load.trip.destination == post and item in dict(load.quantities) for load in booked):
                continue
            quantity = min(standard, remaining[item], capacity)
            if quantity:
                quantities.append((item, quantity))
                remaining[item] -= quantity
                capacity -= quantity
        if quantities:
            busy[trip.vehicle].append(Window(trip.departure, trip.returns))
            planned.append(Load(trip, tuple(quantities)))
    return tuple(planned)


def _project(snapshot: Snapshot, line: SupplyLine, approved: tuple[Load, ...],
             proposed: tuple[Load, ...], stale: bool) -> dict:
    arrivals = confirmed_arrivals(line.inventory)
    loads = []
    for load in (*approved, *proposed):
        quantity = dict(load.quantities).get(line.item, 0)
        if load.trip.destination == line.destination and quantity:
            arrivals[load.trip.arrival] += quantity * SCALE
            loads.append(load)
    demand = hourly_demand(line.inventory, snapshot)
    rows = project_inventory(line.inventory.stock, demand, arrivals, HORIZON)
    shortages = [row for row in rows if row.unmet_demand]
    return {
        "arrival": min((load.trip.arrival for load in loads), default=None),
        "quantity": sum(dict(load.quantities)[line.item] for load in loads),
        "values": [(row.remaining + demand - row.unmet_demand) / SCALE for row in rows],
        "first": shortages[0].hour if shortages else None,
        "hours": len(shortages), "unmet": sum(row.unmet_demand for row in shortages) / SCALE,
        "rate": demand / SCALE, "stale": stale,
    }


@lru_cache(maxsize=len(SCENARIOS))
def _comparison(scenario: str) -> dict:
    snapshot, lines, stale, trips = _inputs(scenario)
    routine = _routine(trips, STOCK, ())
    forecasts = [(line.destination, _project(snapshot, line, (), routine, line.destination in stale))
                 for line in lines]
    first = min((projection["first"] for _, projection in forecasts if projection["first"] is not None),
                default=None)
    return {"hours": sum(projection["hours"] for _, projection in forecasts),
            "posts": len({post for post, projection in forecasts if projection["hours"]}),
            "first": first}


@lru_cache(maxsize=64)
def plan_desk(scenario: str, hour: int, bookings: Bookings = ()) -> dict:
    snapshot, lines, stale, trips = _inputs(scenario)
    stock, busy, approved = _resource_state(trips, bookings)
    feasible = tuple(trip for trip in trips if trip.departure >= hour and
                     not any(window.overlaps(trip.departure, trip.returns) for window in busy[trip.vehicle]))
    # Use four-hour dispatch slots and the current hour; allow the first safe slot per route.
    first = {post: min((trip.departure for trip in feasible if trip.destination == post), default=-1)
             for post in POSTS}
    candidates = tuple(trip for trip in feasible if trip.departure % 4 == 0
                       or trip.departure in (hour, first[trip.destination]))
    committed_lines = tuple(replace(line, inventory=replace(
        line.inventory, confirmed_arrivals=tuple(
            (load.trip.arrival, dict(load.quantities)[line.item] * SCALE) for load in approved
            if load.trip.destination == line.destination and line.item in dict(load.quantities)
        ),
    )) for line in lines)
    optimized = optimize_loads(snapshot, candidates, committed_lines, stock, payload_per_unit=SCALE)
    routine = _routine(feasible, stock, approved)
    stress = replace(snapshot, demand_percent=150)
    projections = {}
    for line in lines:
        key = f"{POSTS.index(line.destination)}:{ITEMS.index(line.item)}"
        stale_count = line.destination in stale
        projections[key] = {
            "routine": _project(snapshot, line, approved, routine, stale_count),
            "optimized": _project(snapshot, line, approved, optimized, stale_count),
            "surge": _project(stress, line, approved, routine, stale_count),
            "optimizedSurge": _project(stress, line, approved, optimized, stale_count),
            "committed": _project(snapshot, line, approved, (), stale_count),
        }
    return {
        "lines": projections, "routine": [_manifest(load) for load in routine],
        "optimized": [_manifest(load) for load in optimized], "depotStock": stock,
        "available": sum(not any(window.overlaps(hour, hour + 1) for window in windows)
                         for windows in busy.values()),
        "comparisons": {name: _comparison(name) for name in SCENARIOS},
        "nextArrival": [min((trip.arrival for trip in feasible if trip.destination == post), default=None)
                        for post in POSTS],
    }

"""Planning inputs and projections for the Monsoon Ready simulation."""

from dataclasses import asdict, dataclass, replace
from functools import lru_cache

from .forecasting import Observation, prepare_inventory
from .field_reports import FieldReport, apply_field_reports
from .inventory import confirmed_arrivals, project_inventory
from .network import Post, Road, Snapshot, Trip, Vehicle, Window, candidate_trips, route_issue
from .planning import Load, SupplyLine, optimize_loads

HORIZON = 72
ROUTE_HORIZON = HORIZON + 24
SCALE = 10  # Project tenths of a unit while shipping whole litres and kits.
POSTS = ("Foothill Post", "Valley Post", "Ridge Post")
ITEMS = ("rations", "water", "hygiene")
SCENARIOS = ("Normal", "Forecast closure", "Demand surge", "Late field report")
STOCK = dict(zip(ITEMS, (144, 300, 72), strict=True))
VEHICLES = (Vehicle("Truck 01", 180 * SCALE), Vehicle("Truck 02", 180 * SCALE))
Bookings = tuple[tuple[str, tuple[tuple[str, int], ...]], ...]


@dataclass(frozen=True)
class Execution:
    booking_id: str
    departed: int
    delivered: int | None = None
    returned: int | None = None
    received: tuple[tuple[str, int], ...] = ()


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

    network = Snapshot(ROUTE_HORIZON, "Depot", sum(STOCK.values()) * SCALE,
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
             proposed: tuple[Load, ...], count_age: int) -> dict:
    arrivals = confirmed_arrivals(line.inventory)
    for load in (*approved, *proposed):
        quantity = dict(load.quantities).get(line.item, 0)
        if load.trip.destination == line.destination and quantity:
            arrivals[load.trip.arrival] += quantity * SCALE
    demand = line.demand_by_hour(snapshot)
    rows = project_inventory(line.inventory.stock, demand, arrivals, HORIZON, counts=dict(line.counts))
    shortages = [row for row in rows if row.unmet_demand]
    return {
        "arrival": min((hour for hour, units in arrivals.items() if units), default=None),
        "quantity": sum(arrivals.values()) / SCALE,
        "values": [(row.remaining + demand[row.hour] - row.unmet_demand) / SCALE for row in rows],
        "rates": [rate / SCALE for rate in demand],
        "first": shortages[0].hour if shortages else None,
        "hours": len(shortages), "unmet": sum(row.unmet_demand for row in shortages) / SCALE,
        "rate": demand[0] / SCALE, "stale": count_age > 12, "countAgeHours": count_age,
    }


@lru_cache(maxsize=64)
def _network_state(scenario: str, reports: tuple[FieldReport, ...]):
    snapshot, lines, stale, baseline_trips = _inputs(scenario)
    snapshot, lines, road_windows = apply_field_reports(snapshot, lines, reports, ROUTE_HORIZON)
    network = replace(snapshot, horizon=ROUTE_HORIZON)
    trips = (tuple(trip for trip in candidate_trips(network) if trip.arrival < HORIZON)
             if reports else baseline_trips)
    return snapshot, lines, stale, road_windows, network, trips


@lru_cache(maxsize=64)
def _comparison(scenario: str, reports: tuple[FieldReport, ...]) -> dict:
    snapshot, lines, stale, _, _, trips = _network_state(scenario, reports)
    routine = _routine(trips, STOCK, ())
    forecasts = [(line.destination, _project(snapshot, line, (), routine, 16 if line.destination in stale else 2))
                 for line in lines]
    first = min((projection["first"] for _, projection in forecasts if projection["first"] is not None),
                default=None)
    return {"hours": sum(projection["hours"] for _, projection in forecasts),
            "posts": len({post for post, projection in forecasts if projection["hours"]}),
            "first": first}


def _recorded_arrival(load: Load, execution: Execution) -> Load:
    return Load(replace(load.trip, arrival=execution.delivered), execution.received)


def _validate_execution(load: Load, execution: Execution):
    trip = load.trip
    planned = dict(load.quantities)
    reported = dict(execution.received)
    if execution.departed < trip.departure:
        raise ValueError("Record departure at or after the scheduled departure hour.")
    if execution.delivered is None:
        if execution.returned is not None or reported:
            raise ValueError("Record the delivery before closing the trip.")
        return
    earliest_arrival = execution.departed + trip.arrival - trip.departure
    if execution.delivered < earliest_arrival:
        raise ValueError("The receipt falls outside the trip's feasible delivery hours.")
    if reported.keys() != planned.keys() or any(not 0 <= amount <= planned[item] for item, amount in reported.items()):
        raise ValueError("Received quantities must match the manifest items and stay within booked amounts.")
    if execution.returned is not None:
        earliest_return = execution.delivered + trip.returns - trip.arrival
        if execution.returned < earliest_return:
            raise ValueError("Check the reported return hour against the delivery time and return drive.")


def _check_bookings(network: Snapshot, approved: tuple[Load, ...], busy: dict[str, list[Window]], hour: int,
                    executions: tuple[Execution, ...]):
    roads = {road.name: road for road in network.roads}
    vehicles = {vehicle.name: vehicle for vehicle in network.vehicles}
    arrivals = []
    issues = {}
    held = set()
    executed_until: dict[str, int] = {}
    activity = {execution.booking_id: execution for execution in executions}
    if (len(activity) != len(executions)
            or not activity.keys() <= {_trip_id(load.trip) for load in approved}):
        raise ValueError("Shipment progress must refer to distinct approved bookings.")
    for load in sorted(approved, key=lambda load: load.trip.departure):
        trip = load.trip
        booking_id = _trip_id(trip)
        execution = activity.get(booking_id)
        vehicle = vehicles[trip.vehicle]
        if execution is not None:
            _validate_execution(load, execution)
            if executed_until.get(trip.vehicle, 0) > execution.departed:
                raise ValueError("This truck has a previous trip without a recorded return.")
            if execution.delivered is not None:
                arrivals.append(_recorded_arrival(load, execution))
            if execution.returned is not None:
                busy[trip.vehicle].append(Window(trip.departure, execution.returned))
                executed_until[trip.vehicle] = execution.returned
                continue
            # A tracked truck stays reserved until a return is recorded. The next booking needs review.
            busy[trip.vehicle].append(Window(trip.departure, ROUTE_HORIZON))
            executed_until[trip.vehicle] = ROUTE_HORIZON
            delay = execution.departed - trip.departure
            trip = replace(trip, departure=execution.departed, arrival=trip.arrival + delay,
                           returns=trip.returns + delay, route=tuple(
                               replace(leg, start=leg.start + delay, end=leg.end + delay) for leg in trip.route))
        issue = route_issue(network, trip, roads)
        if not vehicle.available(trip.departure, trip.returns):
            issue = "The truck is unavailable for part of the booked round trip."
        previously_held = trip.vehicle in held or (execution is None and executed_until.get(trip.vehicle, 0) > trip.departure)
        if previously_held:
            issue = "An earlier booking on this truck needs review."
        arrival_safe = (not previously_held and vehicle.available(trip.departure, trip.arrival)
                        and all(roads[leg.road].permits(leg.start, leg.end)
                                for leg in trip.route if leg.end <= trip.arrival))
        if execution is not None and execution.delivered is None and trip.arrival <= hour:
            issue = issue or "The expected delivery hour passed without a driver receipt."
            arrival_safe = False
        if arrival_safe and (execution is None or execution.delivered is None):
            arrivals.append(replace(load, trip=trip))
        if issue is not None:
            held.add(trip.vehicle)
            issues[booking_id] = {"reason": issue, "arrivalAtRisk": not arrival_safe and not (execution and execution.delivered is not None)}
            if trip.departure < hour:
                busy[trip.vehicle].append(Window(trip.departure, ROUTE_HORIZON))
    return tuple(arrivals), issues


@lru_cache(maxsize=64)
def plan_desk(scenario: str, hour: int, bookings: Bookings = (),
              reports: tuple[FieldReport, ...] = (), protect_surge: bool = False,
              executions: tuple[Execution, ...] = ()) -> dict:
    snapshot, lines, stale, road_windows, network, trips = _network_state(scenario, reports)
    # Recheck old commitments against the updated conditions without losing their identity.
    stock, busy, approved = _resource_state(_inputs("Normal")[3], bookings)
    arrivals, issues = _check_bookings(network, approved, busy, hour, executions)
    feasible = tuple(trip for trip in trips if trip.departure >= hour and
                     not any(window.overlaps(trip.departure, trip.returns) for window in busy[trip.vehicle]))
    # Use four-hour dispatch slots and the current hour; allow the first safe slot per route.
    first = {post: min((trip.departure for trip in feasible if trip.destination == post), default=-1)
             for post in POSTS}
    candidates = tuple(trip for trip in feasible if trip.departure % 4 == 0
                       or trip.departure in (hour, first[trip.destination]))
    committed_lines = tuple(replace(line, inventory=replace(
        line.inventory, confirmed_arrivals=(*line.inventory.confirmed_arrivals, *(
            (load.trip.arrival, dict(load.quantities)[line.item] * SCALE) for load in arrivals
            if load.trip.destination == line.destination and line.item in dict(load.quantities)
        )),
    )) for line in lines)
    stress = replace(snapshot, demand_percent=150)
    optimized = optimize_loads(stress if protect_surge else snapshot, candidates, committed_lines,
                               stock, payload_per_unit=SCALE)
    routine = _routine(feasible, stock, arrivals)
    projections = {}
    for line in lines:
        key = f"{POSTS.index(line.destination)}:{ITEMS.index(line.item)}"
        initial_count = -16 if line.destination in stale else -2
        last_count = max((start for start, _ in line.counts if start <= hour), default=initial_count)
        count_age = hour - last_count
        projections[key] = {
            "routine": _project(snapshot, line, arrivals, routine, count_age),
            "optimized": _project(snapshot, line, arrivals, optimized, count_age),
            "surge": _project(stress, line, arrivals, routine, count_age),
            "optimizedSurge": _project(stress, line, arrivals, optimized, count_age),
            "committed": _project(snapshot, line, arrivals, (), count_age),
        }
    fleet_windows = {vehicle.name: [asdict(window) for window in (*vehicle.commitments, *busy[vehicle.name])]
                     for vehicle in network.vehicles}
    return {
        "lines": projections, "routine": [_manifest(load) for load in routine],
        "optimized": [_manifest(load) for load in optimized], "depotStock": stock,
        "available": sum(not any(window["start"] <= hour < window["end"] for window in windows)
                         for windows in fleet_windows.values()),
        "fleetWindows": fleet_windows,
        "roadWindows": [[asdict(window) for window in road_windows[post]] for post in POSTS],
        "bookingIssues": issues,
        "protectedSurge": protect_surge,
        "comparisons": {name: _comparison(name, reports) for name in SCENARIOS},
        "nextArrival": [min((trip.arrival for trip in feasible if trip.destination == post), default=None)
                        for post in POSTS],
    }

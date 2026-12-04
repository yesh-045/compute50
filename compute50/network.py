from dataclasses import dataclass
from collections import defaultdict


@dataclass(frozen=True)
class Window:
    start: int
    end: int

    def __post_init__(self):
        if type(self.start) is not int or type(self.end) is not int or self.start >= self.end:
            raise ValueError("A time window needs integer hours with start before end.")

    def overlaps(self, start: int, end: int) -> bool:
        return start < self.end and end > self.start


@dataclass(frozen=True)
class Post:
    name: str
    stock: int
    consumption: tuple[int, ...]
    confirmed_arrivals: tuple[tuple[int, int], ...] = ()

    def __post_init__(self):
        if type(self.stock) is not int or self.stock < 0:
            raise ValueError("Opening stock must be a nonnegative integer.")
        if not self.consumption or any(type(rate) is not int or rate < 0
                                       for rate in self.consumption):
            raise ValueError("Consumption needs at least one nonnegative integer observation.")
        if any(type(hour) is not int or hour < 0 or type(litres) is not int or litres < 0
               for hour, litres in self.confirmed_arrivals):
            raise ValueError("Confirmed arrivals need a nonnegative integer hour and quantity.")


@dataclass(frozen=True)
class Vehicle:
    name: str
    capacity: int
    available_at: int = 0
    commitments: tuple[Window, ...] = ()

    def __post_init__(self):
        if (type(self.capacity) is not int or self.capacity < 0
                or type(self.available_at) is not int):
            raise ValueError("Vehicle capacity must be nonnegative and availability an integer hour.")

    def available(self, start: int, end: int) -> bool:
        return start >= self.available_at and not any(
            window.overlaps(start, end) for window in self.commitments
        )


@dataclass(frozen=True)
class TravelTime:
    window: Window
    hours: int

    def __post_init__(self):
        if type(self.hours) is not int or self.hours < 1:
            raise ValueError("Road travel time must be a positive integer.")


@dataclass(frozen=True)
class Road:
    name: str
    source: str
    destination: str
    hours: int
    closures: tuple[Window, ...] = ()
    travel_times: tuple[TravelTime, ...] = ()

    def __post_init__(self):
        if type(self.hours) is not int or self.hours < 1:
            raise ValueError("Road travel time must be a positive integer.")
        windows = sorted((period.window for period in self.travel_times), key=lambda w: w.start)
        if any(first.end > second.start for first, second in zip(windows, windows[1:])):
            raise ValueError(f"Travel time windows overlap on {self.name}.")

    def traversal_end(self, start: int) -> int | None:
        hours = next((period.hours for period in self.travel_times
                      if period.window.start <= start < period.window.end), self.hours)
        end = start + hours
        if any(window.overlaps(start, end) for window in self.closures):
            return None
        return end

    def permits(self, start: int, end: int) -> bool:
        return self.traversal_end(start) == end


@dataclass(frozen=True)
class Snapshot:
    horizon: int
    depot: str
    depot_stock: int
    posts: tuple[Post, ...]
    vehicles: tuple[Vehicle, ...]
    roads: tuple[Road, ...]
    demand_percent: int = 100
    waiting_nodes: tuple[str, ...] = ()

    def __post_init__(self):
        if (type(self.horizon) is not int or self.horizon < 1
                or type(self.depot_stock) is not int or self.depot_stock < 0
                or type(self.demand_percent) is not int or self.demand_percent < 0):
            raise ValueError("Supply, demand percentage and horizon must be nonnegative integers,"
                             " with a positive horizon.")
        for entries in (self.posts, self.vehicles, self.roads):
            names = [entry.name for entry in entries]
            if any(not isinstance(name, str) or not name for name in names):
                raise ValueError("Posts, vehicles and roads need nonempty names.")
            if len(names) != len(set(names)):
                raise ValueError("Post, vehicle and road names must be unique within each group.")
        places = [self.depot, *self.waiting_nodes]
        for road in self.roads:
            places.extend((road.source, road.destination))
        if any(not isinstance(place, str) or not place for place in places):
            raise ValueError("Network nodes need nonempty names.")
        if any(post.name == self.depot for post in self.posts):
            raise ValueError("A delivery post must differ from the depot.")


@dataclass(frozen=True)
class Leg:
    road: str
    source: str
    destination: str
    start: int
    end: int


@dataclass(frozen=True)
class Trip:
    vehicle: str
    destination: str
    departure: int
    arrival: int
    returns: int
    capacity: int
    route: tuple[Leg, ...]


@dataclass(frozen=True)
class Delivery:
    trip: Trip
    litres: int


def route_issue(snapshot: Snapshot, trip: Trip, roads: dict[str, Road]) -> str | None:
    """Check the recorded path and timing against the current network."""
    if not 0 <= trip.departure < trip.arrival < trip.returns <= snapshot.horizon:
        return "The trip timing falls outside the planning horizon or is out of order."

    node, hour = snapshot.depot, trip.departure
    arrival = None
    for index, leg in enumerate(trip.route):
        if leg.source != node or leg.start < hour or (index and node == snapshot.depot):
            return "The route is disconnected or returns to the depot before its final leg."
        if leg.start > hour and (index == 0 or node not in snapshot.waiting_nodes):
            return f"The planned wait at {node} is outside the permitted waiting locations."
        road = roads.get(leg.road)
        if (road is None or (road.source, road.destination) != (leg.source, leg.destination)
                or not road.permits(leg.start, leg.end)):
            return f"{leg.road} cannot be traversed at the planned time."
        node, hour = leg.destination, leg.end
        if node == trip.destination and arrival is None:
            arrival = hour

    if arrival != trip.arrival or node != snapshot.depot or hour != trip.returns:
        return "The route does not match its declared arrival and return."
    return None


def _round_trips(snapshot: Snapshot, destination: str, departure: int,
                 outgoing: dict[tuple[str, int], list[Leg]]):
    # Each layer contains the reachable junctions at that hour, in either trip phase.
    # For the same state, keeping the earliest delivery dominates all later deliveries.
    layers = [{} for _ in range(snapshot.horizon + 1)]
    layers[departure][snapshot.depot, False] = (departure, ())
    best_arrival = snapshot.horizon + 1
    for hour in range(departure, snapshot.horizon + 1):
        for (node, delivered), (arrival, route) in layers[hour].items():
            if node == snapshot.depot and delivered:
                if arrival < best_arrival:
                    best_arrival = arrival
                    yield arrival, hour, route
                continue

            if node != snapshot.depot and node in snapshot.waiting_nodes and hour < snapshot.horizon:
                state = (node, delivered)
                previous = layers[hour + 1].get(state)
                if previous is None or arrival < previous[0]:
                    layers[hour + 1][state] = (arrival, route)

            for leg in outgoing.get((node, hour), ()):
                reaches_post = not delivered and leg.destination == destination
                if leg.destination == snapshot.depot and not delivered:
                    continue
                state = (leg.destination, delivered or reaches_post)
                next_arrival = leg.end if reaches_post else arrival
                previous = layers[leg.end].get(state)
                if previous is None or next_arrival < previous[0]:
                    layers[leg.end][state] = (next_arrival, (*route, leg))


def candidate_trips(snapshot: Snapshot) -> tuple[Trip, ...]:
    """Keep each arrival/return trade-off for a post and departure hour."""
    if not snapshot.posts or not any(vehicle.capacity > 0 for vehicle in snapshot.vehicles):
        return ()
    outgoing: dict[tuple[str, int], list[Leg]] = defaultdict(list)
    for road in snapshot.roads:
        for start in range(snapshot.horizon):
            end = road.traversal_end(start)
            if end is not None and end <= snapshot.horizon:
                outgoing[road.source, start].append(
                    Leg(road.name, road.source, road.destination, start, end)
                )
    trips = []
    for post in snapshot.posts:
        for start in range(snapshot.horizon):
            vehicles = [vehicle for vehicle in snapshot.vehicles
                        if vehicle.capacity > 0 and vehicle.available(start, start + 1)]
            if not vehicles:
                continue
            for arrival, end, route in _round_trips(snapshot, post.name, start, outgoing):
                for vehicle in vehicles:
                    if vehicle.available(start, end):
                        trips.append(Trip(vehicle.name, post.name, start, arrival, end,
                                          vehicle.capacity, route))
    return tuple(trips)

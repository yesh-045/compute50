from dataclasses import dataclass
from collections import defaultdict


@dataclass(frozen=True)
class Window:
    start: int
    end: int

    def overlaps(self, start: int, end: int) -> bool:
        return start < self.end and end > self.start


@dataclass(frozen=True)
class Post:
    name: str
    stock: int
    consumption: tuple[int, ...]
    confirmed_arrivals: tuple[tuple[int, int], ...] = ()


@dataclass(frozen=True)
class Vehicle:
    name: str
    capacity: int
    available_at: int = 0
    commitments: tuple[Window, ...] = ()

    def available(self, start: int, end: int) -> bool:
        return start >= self.available_at and not any(
            window.overlaps(start, end) for window in self.commitments
        )


@dataclass(frozen=True)
class Road:
    name: str
    source: str
    destination: str
    hours: int
    closures: tuple[Window, ...] = ()

    def __post_init__(self):
        if self.hours < 1:
            raise ValueError("Road travel time must be at least one hour.")

    def permits(self, start: int, end: int) -> bool:
        return end - start == self.hours and not any(
            window.overlaps(start, end) for window in self.closures
        )


@dataclass(frozen=True)
class Snapshot:
    horizon: int
    depot: str
    depot_stock: int
    posts: tuple[Post, ...]
    vehicles: tuple[Vehicle, ...]
    roads: tuple[Road, ...]
    demand_percent: int = 100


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


def _round_trips(snapshot: Snapshot, destination: str, departure: int,
                 outgoing: dict[str, list[Road]]):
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

            for road in outgoing.get(node, ()):
                end = hour + road.hours
                if end > snapshot.horizon or not road.permits(hour, end):
                    continue
                reaches_post = not delivered and road.destination == destination
                if road.destination == snapshot.depot and not delivered:
                    continue
                state = (road.destination, delivered or reaches_post)
                next_arrival = end if reaches_post else arrival
                previous = layers[end].get(state)
                if previous is None or next_arrival < previous[0]:
                    leg = Leg(road.name, node, road.destination, hour, end)
                    layers[end][state] = (next_arrival, (*route, leg))


def candidate_trips(snapshot: Snapshot) -> tuple[Trip, ...]:
    outgoing: dict[str, list[Road]] = defaultdict(list)
    for road in snapshot.roads:
        outgoing[road.source].append(road)
    trips = []
    for post in snapshot.posts:
        for start in range(snapshot.horizon):
            for arrival, end, route in _round_trips(snapshot, post.name, start, outgoing):
                if arrival == snapshot.horizon:
                    continue
                for vehicle in snapshot.vehicles:
                    if vehicle.available(start, end) and vehicle.capacity > 0:
                        trips.append(Trip(vehicle.name, post.name, start, arrival, end,
                                          vehicle.capacity, route))
    return tuple(trips)

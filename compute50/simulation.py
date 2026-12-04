from dataclasses import dataclass, replace

from .forecasting import Observation, PreparedInventory, prepare_inventory
from .inventory import project_post, stockout_hour
from .network import Delivery, Road, Snapshot, Vehicle, Window, route_issue


@dataclass(frozen=True)
class PostOutcome:
    destination: str
    first_shortage_hour: int | None
    shortage_hours: int
    unmet_litres: int


@dataclass(frozen=True)
class RejectedDelivery:
    delivery: Delivery
    reason: str


@dataclass(frozen=True)
class Outcome:
    posts: tuple[PostOutcome, ...]
    rejected: tuple[RejectedDelivery, ...]

    @property
    def unmet_litres(self) -> int:
        return sum(post.unmet_litres for post in self.posts)

    @property
    def shortage_post_hours(self) -> int:
        return sum(post.shortage_hours for post in self.posts)


def demo_inventory() -> tuple[PreparedInventory, ...]:
    return tuple(
        prepare_inventory(
            post,
            as_of=0,
            counts=(Observation(f"{post}-count", -2, count),),
            usage=tuple(Observation(f"{post}-usage-{hour}", hour, 5) for hour in range(-11, 1)),
            fallback_rate=5,
        )
        for post, count in (("Post A", 70), ("Post B", 130))
    )


def demo_scenarios(inventory: tuple[PreparedInventory, ...] | None = None) -> dict[str, Snapshot]:
    if inventory is None:
        inventory = demo_inventory()
    baseline = Snapshot(
        horizon=48,
        depot="Depot",
        depot_stock=300,
        posts=tuple(entry.post for entry in inventory if entry.post is not None),
        vehicles=(Vehicle("Truck 01", 180),),
        roads=(
            Road("A-outbound", "Depot", "Post A", 2),
            Road("A-return", "Post A", "Depot", 2),
            Road("B-outbound", "Depot", "Post B", 4),
            Road("B-return", "Post B", "Depot", 4),
        ),
    )
    closure = Window(8, 36)
    adverse_roads = tuple(
        replace(road, closures=(closure,)) if "Post B" in (road.source, road.destination)
        else road
        for road in baseline.roads
    )
    return {
        "Baseline": baseline,
        "Demand surge (+60%)": replace(baseline, demand_percent=160),
        "Road closure (hours 8-36)": replace(baseline, roads=adverse_roads),
        "Truck unavailable": replace(baseline, vehicles=()),
    }


def simulate(snapshot: Snapshot, plan: tuple[Delivery, ...]) -> Outcome:
    """Replay a fixed plan. A trip that cannot finish safely is held at the depot."""
    vehicles = {vehicle.name: vehicle for vehicle in snapshot.vehicles}
    roads = {road.name: road for road in snapshot.roads}
    destinations = {post.name for post in snapshot.posts}
    delivered = []
    rejected = []
    next_available: dict[str, int] = {}
    depot_stock = snapshot.depot_stock
    for delivery in sorted(plan, key=lambda delivery: delivery.trip.departure):
        trip = delivery.trip
        vehicle = vehicles.get(trip.vehicle)
        if (vehicle is None or not vehicle.available(trip.departure, trip.returns)
                or trip.departure < next_available.get(trip.vehicle, 0)):
            reason = f"{trip.vehicle} is unavailable for the planned round trip."
        elif trip.destination not in destinations:
            reason = f"{trip.destination} is absent from the current snapshot."
        elif (problem := route_issue(snapshot, trip, roads)) is not None:
            reason = problem
        elif not 0 < delivery.litres <= min(vehicle.capacity, depot_stock):
            reason = "The planned load exceeds available stock or vehicle capacity."
        else:
            delivered.append(delivery)
            depot_stock -= delivery.litres
            next_available[trip.vehicle] = trip.returns
            continue
        rejected.append(RejectedDelivery(delivery, reason))

    posts = []
    for post in snapshot.posts:
        rows = project_post(snapshot, post, tuple(delivered))
        posts.append(PostOutcome(post.name, stockout_hour(rows),
                                 sum(row.unmet_demand > 0 for row in rows),
                                 sum(row.unmet_demand for row in rows)))
    return Outcome(tuple(posts), tuple(rejected))

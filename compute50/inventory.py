from collections import Counter
from dataclasses import dataclass
from math import floor

from .network import Delivery, Post, Snapshot


@dataclass(frozen=True)
class Forecast:
    hourly_demand: int
    mean_absolute_error: float


@dataclass(frozen=True)
class InventoryHour:
    hour: int
    remaining: int
    unmet_demand: int


def forecast_consumption(history: tuple[int, ...], alpha: float = 0.4) -> Forecast:
    if not history or any(value < 0 for value in history):
        raise ValueError("Consumption needs at least one nonnegative observation.")
    if not 0 < alpha <= 1:
        raise ValueError("Alpha must be in (0, 1].")
    estimate = history[0]
    error = 0.0
    for observation in history[1:]:
        error += abs(observation - estimate)
        estimate = alpha * observation + (1 - alpha) * estimate
    return Forecast(floor(estimate + 0.5), error / max(1, len(history) - 1))


def hourly_demand(post: Post, snapshot: Snapshot) -> int:
    return (forecast_consumption(post.consumption).hourly_demand * snapshot.demand_percent
            + 50) // 100


def confirmed_arrivals(post: Post) -> Counter[int]:
    arrivals: Counter[int] = Counter()
    for hour, litres in post.confirmed_arrivals:
        arrivals[hour] += litres
    return arrivals


def project_inventory(stock: int, demand: int | tuple[int, ...], arrivals: dict[int, int],
                      hours: int, *, counts: dict[int, int] | None = None):
    projection = []
    counts = counts or {}
    for hour in range(hours):
        rate = demand if isinstance(demand, int) else demand[hour]
        available = counts.get(hour, stock) + arrivals.get(hour, 0)
        stock = max(0, available - rate)
        projection.append(InventoryHour(hour, stock, max(0, rate - available)))
    return tuple(projection)


def project_post(snapshot: Snapshot, post: Post, deliveries: tuple[Delivery, ...] = ()):
    arrivals = confirmed_arrivals(post)
    for delivery in deliveries:
        if delivery.trip.destination == post.name:
            arrivals[delivery.trip.arrival] += delivery.litres
    return project_inventory(post.stock, hourly_demand(post, snapshot), arrivals, snapshot.horizon)


def stockout_hour(projection: tuple[InventoryHour, ...]) -> int | None:
    return next((entry.hour for entry in projection if entry.unmet_demand), None)

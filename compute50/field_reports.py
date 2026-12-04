from dataclasses import dataclass, replace

from .network import Snapshot, Window
from .planning import SupplyLine


@dataclass(frozen=True)
class FieldReport:
    kind: str
    target: str
    hour: int
    evidence: str
    source: str
    item: str | None = None
    tenths: int | None = None
    until: int | None = None

    @property
    def applies(self) -> bool:
        return self.evidence == "verified" or (
            self.evidence == "forecast" and self.kind in ("closed", "demand", "unavailable")
        )


def _windows(initial: tuple[Window, ...], events: tuple[FieldReport, ...],
             horizon: int) -> tuple[Window, ...]:
    unavailable = [any(window.start <= hour < window.end for window in initial) for hour in range(horizon)]
    for report in sorted(events, key=lambda event: event.hour):
        end = min(report.until if report.until is not None else horizon, horizon)
        blocked = report.kind in ("closed", "unavailable")
        for hour in range(report.hour, end):
            unavailable[hour] = blocked
    windows = []
    start = None
    for hour, blocked in enumerate((*unavailable, False)):
        if blocked and start is None:
            start = hour
        elif not blocked and start is not None:
            windows.append(Window(start, hour))
            start = None
    return tuple(windows)


def apply_field_reports(snapshot: Snapshot, lines: tuple[SupplyLine, ...],
                        reports: tuple[FieldReport, ...], route_horizon: int):
    applied = tuple(report for report in reports if report.applies)
    road_windows = {
        post.name: _windows(
            next(road.closures for road in snapshot.roads if road.name == f"{post.name} access outbound"),
            tuple(report for report in applied if report.target == post.name and report.kind in ("closed", "open")),
            route_horizon,
        )
        for post in snapshot.posts
    }
    roads = tuple(replace(road, closures=road_windows[road.source if road.source in road_windows else road.destination])
                  if " access " in road.name else road for road in snapshot.roads)
    vehicles = tuple(replace(vehicle, commitments=_windows(
        vehicle.commitments,
        tuple(report for report in applied if report.target == vehicle.name
              and report.kind in ("unavailable", "available")), route_horizon,
    )) for vehicle in snapshot.vehicles)
    updated = []
    for line in lines:
        observations = tuple(report for report in applied if report.target == line.destination and report.item == line.item)
        counts = tuple((report.hour, report.tenths) for report in observations if report.kind == "stock")
        changes = tuple((report.hour, report.tenths) for report in observations if report.kind == "demand")
        arrivals = tuple((report.hour, report.tenths) for report in observations if report.kind == "inbound")
        inventory = replace(line.inventory, confirmed_arrivals=(*line.inventory.confirmed_arrivals, *arrivals))
        updated.append(replace(line, inventory=inventory, counts=counts, rate_changes=changes))
    return replace(snapshot, roads=roads, vehicles=vehicles), tuple(updated), road_windows

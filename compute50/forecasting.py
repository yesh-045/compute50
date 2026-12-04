from dataclasses import dataclass, replace

from .inventory import forecast_consumption, hourly_demand, project_post, stockout_hour
from .network import Post, Snapshot, Window


@dataclass(frozen=True)
class Observation:
    report_id: str
    observed_hour: int
    litres: int
    unit: str = "L"
    verified: bool = True


@dataclass(frozen=True)
class Inbound:
    shipment_id: str
    reported_hour: int
    eta_hour: int
    litres: int
    unit: str = "L"
    confirmed: bool = True


@dataclass(frozen=True)
class PreparedInventory:
    destination: str
    post: Post | None
    count_age_hours: int | None
    latest_usage_age_hours: int | None
    observed_usage_since_count: int | None
    demand_source: str | None
    issues: tuple[str, ...]


def _validate_quantity(litres: int, unit: str):
    if unit != "L" or type(litres) is not int or litres < 0:
        raise ValueError("Quantities must be nonnegative whole litres with unit L.")


def _validate_hour(hour: int):
    if type(hour) is not int:
        raise ValueError("Timestamps must be integer hours on the snapshot clock.")


def _hourly_observations(reports: tuple[Observation, ...], as_of: int) -> dict[int, int]:
    by_id: dict[str, Observation] = {}
    by_hour: dict[int, int] = {}
    for report in reports:
        _validate_hour(report.observed_hour)
        _validate_quantity(report.litres, report.unit)
        if report.observed_hour > as_of:
            raise ValueError(f"Observation {report.report_id} is later than the snapshot.")
        if by_id.setdefault(report.report_id, report) != report:
            raise ValueError(f"Conflicting versions of report {report.report_id}.")
        if report.verified and by_hour.setdefault(report.observed_hour, report.litres) != report.litres:
            raise ValueError(f"Conflicting verified observations for hour {report.observed_hour}.")
    return by_hour


def _confirmed_shipments(reports: tuple[Inbound, ...], as_of: int) -> dict[str, Inbound]:
    revisions: dict[tuple[str, int], Inbound] = {}
    latest: dict[str, Inbound] = {}
    for report in reports:
        _validate_hour(report.reported_hour)
        _validate_hour(report.eta_hour)
        _validate_quantity(report.litres, report.unit)
        if report.reported_hour > as_of:
            raise ValueError(f"Shipment update {report.shipment_id} is later than the snapshot.")
        revision = (report.shipment_id, report.reported_hour)
        if revisions.setdefault(revision, report) != report:
            raise ValueError(f"Conflicting updates for shipment {report.shipment_id}.")
        previous = latest.get(report.shipment_id)
        if previous is None or report.reported_hour > previous.reported_hour:
            latest[report.shipment_id] = report
    return {key: report for key, report in latest.items() if report.confirmed}


def prepare_inventory(
    destination: str,
    *,
    as_of: int,
    counts: tuple[Observation, ...],
    usage: tuple[Observation, ...],
    inbound: tuple[Inbound, ...] = (),
    fallback_rate: int | None = None,
    stale_after_hours: int = 12,
    history_hours: int = 24,
    minimum_observations: int = 3,
) -> PreparedInventory:
    """Recalculate a post using all reports known at the given snapshot hour."""
    _validate_hour(as_of)
    if fallback_rate is not None:
        _validate_quantity(fallback_rate, "L")
    if stale_after_hours < 0 or not 1 <= minimum_observations <= history_hours:
        raise ValueError("Freshness and history thresholds must define a valid history window.")

    verified_counts = _hourly_observations(counts, as_of)
    verified_usage = _hourly_observations(usage, as_of)
    shipments = _confirmed_shipments(inbound, as_of)
    issues = []
    count_hour = max(verified_counts, default=None)
    count_age = None if count_hour is None else as_of - count_hour
    latest_usage = max(verified_usage, default=None)
    usage_age = None if latest_usage is None else as_of - latest_usage
    if count_age is None:
        issues.append("No verified stock count.")
    elif count_age > stale_after_hours:
        issues.append("Latest verified stock count is stale.")
    if usage_age is None:
        issues.append("No verified usage observations.")
    elif usage_age > stale_after_hours:
        issues.append("Latest verified usage observation is stale.")

    history = tuple(verified_usage[hour] for hour in sorted(verified_usage)
                    if hour > as_of - history_hours)
    demand_source = "EWMA"
    if len(history) < minimum_observations:
        if fallback_rate is None:
            issues.append("Recent usage history is sparse and no fallback rate is configured.")
            demand_source = None
        else:
            issues.append("Recent usage history is sparse. Using the configured fallback rate.")
            history = (fallback_rate,)
            demand_source = "configured fallback"

    arrivals = []
    for shipment_id, report in sorted(shipments.items()):
        if report.eta_hour < as_of:
            issues.append(f"Shipment {shipment_id} is past ETA. Confirm receipt or update its ETA.")
        else:
            arrivals.append((report.eta_hour - as_of, report.litres))

    post = None
    usage_since_count = None
    if count_hour is not None:
        since_count = [litres for hour, litres in verified_usage.items() if hour > count_hour]
        usage_since_count = sum(since_count)
        if len(since_count) < count_age:
            issues.append("Some hourly usage observations are missing since the stock count.")
        opening_stock = verified_counts[count_hour] - usage_since_count
        if opening_stock < 0:
            issues.append("Usage since the count exceeds verified stock. Check for unrecorded receipts.")
        if demand_source is not None:
            post = Post(destination, max(0, opening_stock), history, tuple(arrivals))

    return PreparedInventory(destination, post, count_age, usage_age, usage_since_count,
                             demand_source, tuple(issues))


def forecast_outlook(snapshot: Snapshot, prepared: PreparedInventory, *,
                     horizon: int = 72, surge_percent: int = 160) -> dict:
    post = prepared.post
    outlook = {}
    rates = () if post is None else (("typical", 100), ("surge", surge_percent))
    for label, demand_percent in rates:
        scenario = replace(snapshot, horizon=horizon, demand_percent=demand_percent)
        projection = project_post(scenario, post)
        shortage_windows: list[Window] = []
        for row in projection:
            if not row.unmet_demand:
                continue
            if shortage_windows and shortage_windows[-1].end == row.hour:
                shortage_windows[-1] = Window(shortage_windows[-1].start, row.hour + 1)
            else:
                shortage_windows.append(Window(row.hour, row.hour + 1))
        outlook[label] = {
            "hourly_demand": hourly_demand(post, scenario),
            "first_shortage_hour": stockout_hour(projection),
            "shortage_windows": [{"start": window.start, "end": window.end}
                                 for window in shortage_windows],
            "unmet_litres": sum(row.unmet_demand for row in projection),
        }
    error = (forecast_consumption(post.consumption).mean_absolute_error
             if post is not None and prepared.demand_source == "EWMA" else None)
    return {
        "item": "Drinking water",
        "as_of_opening_stock_litres": None if post is None else post.stock,
        "horizon_hours": horizon,
        "count_age_hours": prepared.count_age_hours,
        "latest_usage_age_hours": prepared.latest_usage_age_hours,
        "observed_usage_since_count": prepared.observed_usage_since_count,
        "demand_source": prepared.demand_source,
        "mean_absolute_error": error,
        "issues": prepared.issues,
        "assumptions": {
            "typical_demand_percent": 100,
            "surge_demand_percent": surge_percent,
            "arrivals_added_before_hourly_demand": True,
        },
        "scenarios": outlook,
    }

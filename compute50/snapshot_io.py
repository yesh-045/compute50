import json
from pathlib import Path

from .network import Post, Road, Snapshot, TravelTime, Vehicle, Window


def _load_road(data: dict) -> Road:
    fields = dict(data)
    fields["closures"] = tuple(Window(**window) for window in fields.get("closures", ()))
    fields["travel_times"] = tuple(
        TravelTime(Window(**period["window"]), period["hours"])
        for period in fields.get("travel_times", ())
    )
    return Road(**fields)


def load_snapshot(path: Path) -> Snapshot:
    """Load a planning snapshot whose hours are relative to the start of the plan."""
    try:
        with path.open(encoding="utf-8-sig") as source:
            data = json.load(source)
        data["posts"] = tuple(
            Post(**{**post, "consumption": tuple(post["consumption"]),
                    "confirmed_arrivals": tuple(map(tuple, post.get("confirmed_arrivals", ())))})
            for post in data["posts"]
        )
        data["vehicles"] = tuple(
            Vehicle(**{**vehicle, "commitments": tuple(Window(**window) for window in
                                                      vehicle.get("commitments", ()))})
            for vehicle in data["vehicles"]
        )
        data["roads"] = tuple(_load_road(road) for road in data["roads"])
        waiting_nodes = data.get("waiting_nodes", [])
        if not isinstance(waiting_nodes, list):
            raise ValueError("waiting_nodes must be an array of node names.")
        data["waiting_nodes"] = tuple(waiting_nodes)
        return Snapshot(**data)
    except (OSError, TypeError, KeyError, ValueError, AttributeError) as error:
        raise ValueError(f"{path}: {error}") from error

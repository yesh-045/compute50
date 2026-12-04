from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StrictInt, model_validator

from .desk import HORIZON, POSTS, ROUTE_HORIZON, VEHICLES, Execution, plan_desk
from .field_reports import FieldReport

router = APIRouter(prefix="/api/planning", tags=["Dispatch planning"])


Item = Literal["rations", "water", "hygiene"]
TripHour = Annotated[int, Field(strict=True, ge=0, lt=ROUTE_HORIZON)]


class Progress(BaseModel):
    departed: TripHour
    delivered: TripHour | None = None
    returned: TripHour | None = None
    received: dict[Item, StrictInt] = Field(default_factory=dict)


class Booking(BaseModel):
    id: str
    quantities: dict[Item, StrictInt]
    progress: Progress | None = None


class Report(BaseModel):
    kind: Literal["stock", "demand", "inbound", "closed", "open", "unavailable", "available"]
    target: str
    hour: Annotated[int, Field(strict=True, ge=0, lt=HORIZON)]
    evidence: Literal["verified", "forecast", "unverified"]
    source: Annotated[str, Field(min_length=1, max_length=120)]
    item: Literal["rations", "water", "hygiene"] | None = None
    tenths: Annotated[int, Field(strict=True, ge=0, le=100_000)] | None = None
    until: Annotated[int, Field(strict=True, ge=1, le=96)] | None = None

    @model_validator(mode="after")
    def validate_fields(self):
        self.source = self.source.strip()
        if not self.source:
            raise ValueError("Enter a source for the report.")
        stock_report = self.kind in ("stock", "demand", "inbound")
        target_names = tuple(vehicle.name for vehicle in VEHICLES) if self.kind in ("unavailable", "available") else POSTS
        if self.target not in target_names:
            raise ValueError("Select a valid post or truck.")
        if stock_report:
            if self.item is None or self.tenths is None or self.until is not None:
                raise ValueError("Supply reports need an item and quantity.")
            if self.kind == "inbound" and (not self.tenths or self.tenths % 10):
                raise ValueError("External arrivals need a positive quantity in whole units.")
        elif (self.item is not None or self.tenths is not None or
              (self.until is not None and self.until <= self.hour)):
            raise ValueError("A condition must end after it starts.")
        return self


class PlanningRequest(BaseModel):
    scenario: Literal["Normal", "Forecast closure", "Demand surge", "Late field report"]
    hour: Annotated[int, Field(strict=True, ge=0, le=72)]
    bookings: Annotated[list[Booking], Field(max_length=12, default_factory=list)]
    reports: Annotated[list[Report], Field(max_length=48, default_factory=list)]
    protect_surge: bool = False


@router.post("/desk")
def desk(request: PlanningRequest):
    bookings = tuple(sorted((booking.id, tuple(sorted(booking.quantities.items())))
                            for booking in request.bookings))
    try:
        reports = tuple(dict.fromkeys(FieldReport(**report.model_dump()) for report in request.reports))
        executions = tuple(Execution(booking.id, booking.progress.departed, booking.progress.delivered,
                                     booking.progress.returned, tuple(sorted(booking.progress.received.items())))
                           for booking in request.bookings if booking.progress is not None)
        return plan_desk(request.scenario, request.hour, bookings, reports, request.protect_surge, executions)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error

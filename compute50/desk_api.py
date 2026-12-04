from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StrictInt

from .desk import plan_desk

router = APIRouter(prefix="/api/planning", tags=["Dispatch planning"])


class Booking(BaseModel):
    id: str
    quantities: dict[Literal["rations", "water", "hygiene"], StrictInt]


class PlanningRequest(BaseModel):
    scenario: Literal["Normal", "Forecast closure", "Demand surge", "Late field report"]
    hour: Annotated[int, Field(strict=True, ge=0, le=72)]
    bookings: Annotated[list[Booking], Field(max_length=12, default_factory=list)]


@router.post("/desk")
def desk(request: PlanningRequest):
    bookings = tuple(sorted((booking.id, tuple(sorted(booking.quantities.items())))
                            for booking in request.bookings))
    try:
        return plan_desk(request.scenario, request.hour, bookings)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error

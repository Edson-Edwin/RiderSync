from fastapi import APIRouter, Depends, HTTPException, status
from app.modules.routing.schemas import RouteRequest, RouteResponse
from app.modules.routing.client import RoutingClient

router = APIRouter(prefix="/routing", tags=["Routing Engine"])
routing_client = RoutingClient()

@router.post("/calculate-route", response_model=RouteResponse)
async def calculate_route(request: RouteRequest):
    if len(request.waypoints) < 2:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least two waypoints (Origin and Destination) are required to calculate a route."
        )

    return await routing_client.calculate_route(request.waypoints, request.vehicle_profile)

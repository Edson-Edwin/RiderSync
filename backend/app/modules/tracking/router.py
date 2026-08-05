import json
from uuid import UUID
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query, WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.core.dependencies import get_db, get_current_active_user
from app.core.spatial import min_distance_to_route_meters
from app.modules.users.models import User
from app.modules.rides.models import Ride

from app.modules.tracking.service import tracking_cache, kafka_producer, ws_manager
from app.modules.tracking.schemas import (
    LocationUpdate, LocationResponse,
    OffRouteCheckRequest, OffRouteCheckResponse,
    NearbyRidersResponse
)

router = APIRouter(prefix="/tracking", tags=["Live Tracking"])


@router.get("/rides/{ride_id}/locations", response_model=List[LocationResponse])
async def get_live_ride_locations(
    ride_id: UUID,
    current_user: User = Depends(get_current_active_user)
):
    """Retrieve all current live rider positions for a ride from Redis cache."""
    locations = await tracking_cache.get_ride_locations(str(ride_id))
    return locations


@router.post("/check-off-route", response_model=OffRouteCheckResponse)
async def check_off_route(
    payload: OffRouteCheckRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Perform PostGIS / spatial off-route detection for a rider against stored ride polyline."""
    result = await db.execute(select(Ride).where(Ride.id == payload.ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")

    if not ride.route_geometry:
        return OffRouteCheckResponse(
            ride_id=payload.ride_id,
            is_off_route=False,
            distance_off_route_meters=0.0,
            threshold_meters=payload.threshold_meters,
            message="No route geometry stored for this ride."
        )

    try:
        geom = json.loads(ride.route_geometry)
        coords = geom.get("coordinates", [])
    except Exception:
        coords = []

    dist_off = min_distance_to_route_meters(payload.latitude, payload.longitude, coords)
    threshold = payload.threshold_meters or 100.0
    is_off = dist_off > threshold

    if is_off:
        # Publish Kafka event
        await kafka_producer.publish_off_route_alert(str(payload.ride_id), str(current_user.id), dist_off)
        # Broadcast alert to WebSocket group ride room
        alert_msg = {
            "type": "OFF_ROUTE_ALERT",
            "user_id": str(current_user.id),
            "user_name": current_user.full_name,
            "ride_id": str(payload.ride_id),
            "distance_off_route_meters": round(dist_off, 2),
            "message": f"Rider {current_user.full_name} is {round(dist_off, 1)}m off route!"
        }
        await ws_manager.broadcast_to_ride(str(payload.ride_id), alert_msg)

    return OffRouteCheckResponse(
        ride_id=payload.ride_id,
        is_off_route=is_off,
        distance_off_route_meters=round(dist_off, 2),
        threshold_meters=threshold,
        message=f"Rider is {round(dist_off, 1)}m off route." if is_off else "Rider is on route."
    )


@router.get("/nearby-riders", response_model=List[NearbyRidersResponse])
async def get_nearby_riders(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    radius_meters: float = Query(5000.0, ge=100.0, le=50000.0),
    current_user: User = Depends(get_current_active_user)
):
    """Spatial query to find active riders within a given radius using PostGIS / spatial distance."""
    nearby = await tracking_cache.find_nearby_riders(lat, lon, radius_meters)
    return nearby


@router.post("/rides/{ride_id}/location", response_model=LocationResponse)
async def post_location_update(
    ride_id: UUID,
    payload: LocationUpdate,
    current_user: User = Depends(get_current_active_user)
):
    """HTTP REST endpoint for sending telemetry location updates."""
    loc_data = payload.model_dump()
    saved = await tracking_cache.update_location(str(ride_id), str(current_user.id), loc_data)
    await kafka_producer.publish_location_event(str(ride_id), str(current_user.id), saved)

    # Broadcast location update to WebSocket room
    broadcast_payload = {
        "type": "LOCATION_UPDATED",
        "ride_id": str(ride_id),
        "user_id": str(current_user.id),
        "location": saved
    }
    await ws_manager.broadcast_to_ride(str(ride_id), broadcast_payload, exclude_user_id=str(current_user.id))

    return saved


from jose import JWTError, jwt
from app.core.config import settings

@router.websocket("/ws/{ride_id}")
async def tracking_websocket_endpoint(
    websocket: WebSocket,
    ride_id: str,
    token: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None)
):
    """
    Real-time WebSocket endpoint for live GPS location broadcast, Redis caching,
    Kafka event streaming, and group ride notifications with JWT handshake authentication.
    """
    # 1. Extract token from query parameter or HttpOnly cookie
    auth_token = token or websocket.cookies.get("ridersync_token")
    if not auth_token:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Authentication token missing")
        return

    # 2. Decode and validate JWT token
    try:
        payload = jwt.decode(auth_token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        authenticated_user_id = payload.get("sub")
        if not authenticated_user_id:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Invalid token payload")
            return
    except JWTError:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Invalid or expired token")
        return

    active_user_id = authenticated_user_id

    await ws_manager.connect(ride_id, active_user_id, websocket)
    try:
        while True:
            data = await websocket.receive_text()
            try:
                msg = json.loads(data)
                lat = msg.get("latitude")
                lon = msg.get("longitude")

                if lat is not None and lon is not None:
                    loc_payload = {
                        "latitude": lat,
                        "longitude": lon,
                        "speed": msg.get("speed", 0.0),
                        "heading": msg.get("heading", 0.0),
                        "battery_level": msg.get("battery_level")
                    }
                    saved = await tracking_cache.update_location(ride_id, active_user_id, loc_payload)
                    await kafka_producer.publish_location_event(ride_id, active_user_id, saved)

                    broadcast_msg = {
                        "type": "LOCATION_UPDATED",
                        "ride_id": ride_id,
                        "user_id": active_user_id,
                        "location": saved
                    }
                    await ws_manager.broadcast_to_ride(ride_id, broadcast_msg, exclude_user_id=active_user_id)
            except json.JSONDecodeError:
                await websocket.send_json({"error": "Invalid JSON format"})

    except WebSocketDisconnect:
        ws_manager.disconnect(ride_id, active_user_id)

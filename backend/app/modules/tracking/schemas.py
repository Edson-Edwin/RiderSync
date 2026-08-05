from uuid import UUID
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field, ConfigDict

class LocationUpdate(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    speed: Optional[float] = Field(0.0, description="Speed in km/h or m/s")
    heading: Optional[float] = Field(0.0, description="Heading direction in degrees (0-360)")
    battery_level: Optional[float] = Field(None, ge=0.0, le=100.0, description="Device battery percentage")

class LocationResponse(BaseModel):
    user_id: str
    ride_id: str
    latitude: float
    longitude: float
    speed: float
    heading: float
    battery_level: Optional[float] = None
    updated_at: str

class OffRouteCheckRequest(BaseModel):
    ride_id: UUID
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    threshold_meters: Optional[float] = Field(100.0, description="Off-route distance threshold in meters")

class OffRouteCheckResponse(BaseModel):
    ride_id: UUID
    is_off_route: bool
    distance_off_route_meters: float
    threshold_meters: float
    message: str

class NearbyRidersResponse(BaseModel):
    user_id: str
    ride_id: str
    latitude: float
    longitude: float
    distance_meters: float
    speed: float
    updated_at: str

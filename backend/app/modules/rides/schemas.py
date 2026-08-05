from uuid import UUID
from datetime import datetime
from typing import Optional, List, Any
from pydantic import BaseModel, Field, ConfigDict

# Waypoint Schemas
class WaypointBase(BaseModel):
    name: Optional[str] = None
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)

class WaypointCreate(WaypointBase):
    order: Optional[int] = 0

class WaypointResponse(WaypointBase):
    id: UUID
    ride_id: UUID
    order: int
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# Participant Schemas
class ParticipantResponse(BaseModel):
    id: UUID
    ride_id: UUID
    user_id: UUID
    role: str
    status: str
    joined_at: datetime
    full_name: Optional[str] = None
    email: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

class ParticipantRoleUpdate(BaseModel):
    role: str = Field(..., description="Role in ride: leader, co_leader, sweeper, rider")


# Invitation Schemas
class InvitationCreate(BaseModel):
    invitee_id: Optional[UUID] = None
    invitee_email: Optional[str] = None

class InvitationResponse(BaseModel):
    id: UUID
    ride_id: UUID
    inviter_id: UUID
    invitee_id: UUID
    status: str
    created_at: datetime
    updated_at: datetime
    ride_title: Optional[str] = None
    inviter_name: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

class InvitationStatusUpdate(BaseModel):
    status: str = Field(..., description="Invitation status: accepted or declined")


# Ride Schemas
class RideBase(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    description: Optional[str] = None
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    vehicle_profile: str = Field("motorcycle", description="Vehicle routing profile e.g. motorcycle, car")

class RideCreate(RideBase):
    waypoints: List[WaypointCreate] = []

class RideUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=2, max_length=255)
    description: Optional[str] = None
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    vehicle_profile: Optional[str] = None
    waypoints: Optional[List[WaypointCreate]] = None

class RideStatusUpdate(BaseModel):
    status: str = Field(..., description="Status: draft, scheduled, active, completed, cancelled")

class RideResponse(RideBase):
    id: UUID
    creator_id: UUID
    status: str
    total_distance_meters: float
    total_duration_seconds: float
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

class RideDetailResponse(RideResponse):
    route_geometry: Optional[Any] = None
    waypoints: List[WaypointResponse] = []
    participants: List[ParticipantResponse] = []
    invitations: List[InvitationResponse] = []

    model_config = ConfigDict(from_attributes=True)

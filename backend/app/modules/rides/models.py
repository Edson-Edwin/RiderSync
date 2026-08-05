import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Float, Integer, DateTime, ForeignKey, Text, Index
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship as rel
from geoalchemy2 import Geometry

from app.core.database import Base

class Ride(Base):
    __tablename__ = "rides"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    title = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    creator_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(50), nullable=False, default="scheduled")  # draft, scheduled, active, completed, cancelled
    start_time = Column(DateTime(timezone=True), nullable=True)
    end_time = Column(DateTime(timezone=True), nullable=True)
    vehicle_profile = Column(String(50), nullable=False, default="motorcycle")
    total_distance_meters = Column(Float, nullable=False, default=0.0)
    total_duration_seconds = Column(Float, nullable=False, default=0.0)
    route_geometry = Column(Text, nullable=True)  # JSON string of GeoJSON geometry
    route_line = Column(Geometry("LINESTRING", srid=4326, spatial_index=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)

    __table_args__ = (
        Index("idx_rides_route_line_gist", "route_line", postgresql_using="gist"),
        Index("idx_rides_status_created", "status", "created_at"),
    )

    creator = rel("User", foreign_keys=[creator_id], lazy="selectin")
    waypoints = rel("RideWaypoint", back_populates="ride", cascade="all, delete-orphan", order_by="RideWaypoint.order", lazy="selectin")
    participants = rel("RideParticipant", back_populates="ride", cascade="all, delete-orphan", lazy="selectin")
    invitations = rel("RideInvitation", back_populates="ride", cascade="all, delete-orphan", lazy="selectin")


class RideWaypoint(Base):
    __tablename__ = "ride_waypoints"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    ride_id = Column(UUID(as_uuid=True), ForeignKey("rides.id", ondelete="CASCADE"), nullable=False, index=True)
    order = Column(Integer, nullable=False, default=0)
    name = Column(String(255), nullable=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    location = Column(Geometry("POINT", srid=4326, spatial_index=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    __table_args__ = (
        Index("idx_ride_waypoints_location_gist", "location", postgresql_using="gist"),
        Index("idx_ride_waypoints_ride_order", "ride_id", "order"),
    )

    ride = rel("Ride", back_populates="waypoints")


class RideParticipant(Base):
    __tablename__ = "ride_participants"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    ride_id = Column(UUID(as_uuid=True), ForeignKey("rides.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(50), nullable=False, default="rider")  # leader, co_leader, sweeper, rider
    status = Column(String(50), nullable=False, default="joined")  # joined, left
    joined_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    ride = rel("Ride", back_populates="participants")
    user = rel("User", foreign_keys=[user_id], lazy="selectin")


class RideInvitation(Base):
    __tablename__ = "ride_invitations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    ride_id = Column(UUID(as_uuid=True), ForeignKey("rides.id", ondelete="CASCADE"), nullable=False, index=True)
    inviter_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    invitee_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(50), nullable=False, default="pending")  # pending, accepted, declined
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)

    ride = rel("Ride", back_populates="invitations", lazy="selectin")
    inviter = rel("User", foreign_keys=[inviter_id], lazy="selectin")
    invitee = rel("User", foreign_keys=[invitee_id], lazy="selectin")

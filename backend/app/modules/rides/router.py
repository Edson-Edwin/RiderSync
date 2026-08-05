import json
from uuid import UUID
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_, and_

from app.core.database import AsyncSessionLocal
from app.core.dependencies import get_db, get_current_active_user
from app.modules.users.models import User
from app.modules.routing.client import RoutingClient
from app.modules.routing.schemas import Waypoint

from app.modules.rides.models import Ride, RideWaypoint, RideParticipant, RideInvitation
from app.modules.rides.schemas import (
    RideCreate, RideUpdate, RideStatusUpdate, RideResponse, RideDetailResponse,
    WaypointCreate, WaypointResponse,
    ParticipantResponse, ParticipantRoleUpdate,
    InvitationCreate, InvitationResponse, InvitationStatusUpdate
)

router = APIRouter(prefix="/rides", tags=["Ride Management"])
routing_client = RoutingClient()


async def _recalculate_ride_route(waypoints_data: List[WaypointCreate], vehicle_profile: str):
    """Helper to call routing client and return route stats & geometry string."""
    if len(waypoints_data) < 2:
        return 0.0, 0.0, None

    sorted_wps = sorted(waypoints_data, key=lambda w: w.order or 0)
    routing_wps = [Waypoint(latitude=w.latitude, longitude=w.longitude) for w in sorted_wps]
    
    route_res = await routing_client.calculate_route(routing_wps, vehicle_profile)
    geom_str = json.dumps(route_res.geometry.model_dump()) if route_res.geometry else None
    return route_res.distance_meters, route_res.duration_seconds, geom_str


def _build_ride_detail_response(ride: Ride) -> RideDetailResponse:
    waypoints_resp = [
        WaypointResponse(
            id=wp.id,
            ride_id=wp.ride_id,
            order=wp.order,
            name=wp.name,
            latitude=wp.latitude,
            longitude=wp.longitude,
            created_at=wp.created_at
        ) for wp in sorted(ride.waypoints, key=lambda x: x.order)
    ]

    participants_resp = [
        ParticipantResponse(
            id=p.id,
            ride_id=p.ride_id,
            user_id=p.user_id,
            role=p.role,
            status=p.status,
            joined_at=p.joined_at,
            full_name=p.user.full_name if p.user else None,
            email=p.user.email if p.user else None
        ) for p in ride.participants
    ]

    invitations_resp = [
        InvitationResponse(
            id=inv.id,
            ride_id=inv.ride_id,
            inviter_id=inv.inviter_id,
            invitee_id=inv.invitee_id,
            status=inv.status,
            created_at=inv.created_at,
            updated_at=inv.updated_at,
            ride_title=ride.title,
            inviter_name=inv.inviter.full_name if inv.inviter else None
        ) for inv in ride.invitations
    ]

    geom_obj = json.loads(ride.route_geometry) if ride.route_geometry else None

    return RideDetailResponse(
        id=ride.id,
        title=ride.title,
        description=ride.description,
        creator_id=ride.creator_id,
        status=ride.status,
        start_time=ride.start_time,
        end_time=ride.end_time,
        vehicle_profile=ride.vehicle_profile,
        total_distance_meters=ride.total_distance_meters,
        total_duration_seconds=ride.total_duration_seconds,
        created_at=ride.created_at,
        updated_at=ride.updated_at,
        route_geometry=geom_obj,
        waypoints=waypoints_resp,
        participants=participants_resp,
        invitations=invitations_resp
    )


# --- RIDE CRUD ENDPOINTS ---

@router.post("/", response_model=RideDetailResponse, status_code=status.HTTP_201_CREATED)
async def create_ride(
    payload: RideCreate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Create a new ride with multi-stop route creation & ETA calculation."""
    dist, dur, geom_str = await _recalculate_ride_route(payload.waypoints, payload.vehicle_profile)

    new_ride = Ride(
        title=payload.title,
        description=payload.description,
        creator_id=current_user.id,
        status="scheduled",
        start_time=payload.start_time,
        end_time=payload.end_time,
        vehicle_profile=payload.vehicle_profile,
        total_distance_meters=dist,
        total_duration_seconds=dur,
        route_geometry=geom_str
    )
    db.add(new_ride)
    await db.flush()

    # Add Waypoints
    for idx, wp in enumerate(sorted(payload.waypoints, key=lambda w: w.order or 0)):
        waypoint_obj = RideWaypoint(
            ride_id=new_ride.id,
            order=idx,
            name=wp.name,
            latitude=wp.latitude,
            longitude=wp.longitude
        )
        db.add(waypoint_obj)

    # Add Creator as Ride Leader
    creator_participant = RideParticipant(
        ride_id=new_ride.id,
        user_id=current_user.id,
        role="leader",
        status="joined"
    )
    db.add(creator_participant)

    await db.commit()
    
    # Reload complete ride object
    result = await db.execute(select(Ride).where(Ride.id == new_ride.id))
    ride = result.scalar_one()

    return _build_ride_detail_response(ride)


@router.get("/", response_model=List[RideResponse])
async def list_rides(
    status_filter: Optional[str] = Query(None, alias="status"),
    mine_only: bool = Query(False),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """List all scheduled rides or filter user rides."""
    query = select(Ride)
    
    if mine_only:
        # User is creator or participant
        participant_ride_ids = select(RideParticipant.ride_id).where(
            RideParticipant.user_id == current_user.id,
            RideParticipant.status == "joined"
        )
        query = query.where(or_(Ride.creator_id == current_user.id, Ride.id.in_(participant_ride_ids)))

    if status_filter:
        query = query.where(Ride.status == status_filter)

    query = query.order_by(Ride.created_at.desc())
    result = await db.execute(query)
    rides = result.scalars().all()
    return rides


@router.get("/invitations/me", response_model=List[InvitationResponse])
async def list_my_invitations(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """List all pending ride invitations for the current logged-in user."""
    query = select(RideInvitation).where(
        RideInvitation.invitee_id == current_user.id,
        RideInvitation.status == "pending"
    ).order_by(RideInvitation.created_at.desc())
    
    result = await db.execute(query)
    invitations = result.scalars().all()

    resp = []
    for inv in invitations:
        resp.append(
            InvitationResponse(
                id=inv.id,
                ride_id=inv.ride_id,
                inviter_id=inv.inviter_id,
                invitee_id=inv.invitee_id,
                status=inv.status,
                created_at=inv.created_at,
                updated_at=inv.updated_at,
                ride_title=inv.ride.title if inv.ride else None,
                inviter_name=inv.inviter.full_name if inv.inviter else None
            )
        )
    return resp


@router.get("/{ride_id}", response_model=RideDetailResponse)
async def get_ride(
    ride_id: UUID,
    db: AsyncSession = Depends(get_db)
):
    """Get detailed ride information including route, waypoints, participants, and invitations."""
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")
    
    return _build_ride_detail_response(ride)


@router.put("/{ride_id}", response_model=RideDetailResponse)
async def update_ride(
    ride_id: UUID,
    payload: RideUpdate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Update ride metadata and/or multi-stop route waypoints."""
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")

    if ride.creator_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only ride creator can update ride details")

    if payload.title is not None:
        ride.title = payload.title
    if payload.description is not None:
        ride.description = payload.description
    if payload.start_time is not None:
        ride.start_time = payload.start_time
    if payload.end_time is not None:
        ride.end_time = payload.end_time
    if payload.vehicle_profile is not None:
        ride.vehicle_profile = payload.vehicle_profile

    # Update waypoints if provided
    if payload.waypoints is not None:
        # Delete existing waypoints
        for wp in list(ride.waypoints):
            await db.delete(wp)
        await db.flush()

        # Recalculate route
        dist, dur, geom_str = await _recalculate_ride_route(payload.waypoints, ride.vehicle_profile)
        ride.total_distance_meters = dist
        ride.total_duration_seconds = dur
        ride.route_geometry = geom_str

        # Insert new waypoints
        for idx, wp in enumerate(sorted(payload.waypoints, key=lambda w: w.order or 0)):
            waypoint_obj = RideWaypoint(
                ride_id=ride.id,
                order=idx,
                name=wp.name,
                latitude=wp.latitude,
                longitude=wp.longitude
            )
            db.add(waypoint_obj)

    await db.commit()
    db.expire_all()

    # Refresh
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    updated_ride = result.scalar_one()
    return _build_ride_detail_response(updated_ride)


@router.delete("/{ride_id}", status_code=status.HTTP_200_OK)
async def delete_ride(
    ride_id: UUID,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Delete a ride (creator/leader only)."""
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")

    if ride.creator_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only ride creator can delete this ride")

    await db.delete(ride)
    await db.commit()
    return {"message": "Ride deleted successfully", "ride_id": ride_id}


@router.patch("/{ride_id}/status", response_model=RideResponse)
async def update_ride_status(
    ride_id: UUID,
    payload: RideStatusUpdate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Update ride status (scheduled -> active -> completed / cancelled)."""
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")

    # Check participant permissions (Leader or Co-Leader)
    participant_res = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.user_id == current_user.id,
            RideParticipant.status == "joined"
        )
    )
    participant = participant_res.scalar_one_or_none()
    if not participant or participant.role not in ["leader", "co_leader"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only ride leaders or co-leaders can update ride status")

    valid_statuses = ["draft", "scheduled", "active", "completed", "cancelled"]
    if payload.status not in valid_statuses:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid status. Must be one of {valid_statuses}")

    ride.status = payload.status
    await db.commit()
    await db.refresh(ride)
    return ride


# --- RIDE INVITATIONS ENDPOINTS ---

@router.post("/{ride_id}/invitations", response_model=InvitationResponse, status_code=status.HTTP_201_CREATED)
async def invite_rider(
    ride_id: UUID,
    payload: InvitationCreate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Invite a user to a ride (by user ID or email)."""
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")

    # Verify inviter is participant
    participant_res = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.user_id == current_user.id,
            RideParticipant.status == "joined"
        )
    )
    if not participant_res.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Must be a ride participant to send invitations")

    # Find invitee
    target_user = None
    if payload.invitee_id:
        u_res = await db.execute(select(User).where(User.id == payload.invitee_id))
        target_user = u_res.scalar_one_or_none()
    elif payload.invitee_email:
        u_res = await db.execute(select(User).where(User.email == payload.invitee_email))
        target_user = u_res.scalar_one_or_none()

    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitee user not found")

    # Check if already a participant
    existing_part = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.user_id == target_user.id,
            RideParticipant.status == "joined"
        )
    )
    if existing_part.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="User is already a participant in this ride")

    # Check existing invitation
    existing_inv = await db.execute(
        select(RideInvitation).where(
            RideInvitation.ride_id == ride_id,
            RideInvitation.invitee_id == target_user.id,
            RideInvitation.status == "pending"
        )
    )
    if existing_inv.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Pending invitation already exists for this user")

    invitation = RideInvitation(
        ride_id=ride_id,
        inviter_id=current_user.id,
        invitee_id=target_user.id,
        status="pending"
    )
    db.add(invitation)
    await db.commit()
    await db.refresh(invitation)

    return InvitationResponse(
        id=invitation.id,
        ride_id=invitation.ride_id,
        inviter_id=invitation.inviter_id,
        invitee_id=invitation.invitee_id,
        status=invitation.status,
        created_at=invitation.created_at,
        updated_at=invitation.updated_at,
        ride_title=ride.title,
        inviter_name=current_user.full_name
    )


@router.patch("/invitations/{invitation_id}", response_model=InvitationResponse)
async def respond_to_invitation(
    invitation_id: UUID,
    payload: InvitationStatusUpdate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Accept or decline a ride invitation."""
    result = await db.execute(select(RideInvitation).where(RideInvitation.id == invitation_id))
    invitation = result.scalar_one_or_none()
    if not invitation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation not found")

    if invitation.invitee_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to respond to this invitation")

    if payload.status not in ["accepted", "declined"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Status must be 'accepted' or 'declined'")

    invitation.status = payload.status

    if payload.status == "accepted":
        # Check if already participant
        p_res = await db.execute(
            select(RideParticipant).where(
                RideParticipant.ride_id == invitation.ride_id,
                RideParticipant.user_id == current_user.id
            )
        )
        existing_p = p_res.scalar_one_or_none()
        if existing_p:
            existing_p.status = "joined"
        else:
            new_participant = RideParticipant(
                ride_id=invitation.ride_id,
                user_id=current_user.id,
                role="rider",
                status="joined"
            )
            db.add(new_participant)

    await db.commit()
    await db.refresh(invitation)

    return InvitationResponse(
        id=invitation.id,
        ride_id=invitation.ride_id,
        inviter_id=invitation.inviter_id,
        invitee_id=invitation.invitee_id,
        status=invitation.status,
        created_at=invitation.created_at,
        updated_at=invitation.updated_at,
        ride_title=invitation.ride.title if invitation.ride else None,
        inviter_name=invitation.inviter.full_name if invitation.inviter else None
    )


# --- RIDE PARTICIPANTS ENDPOINTS ---

@router.post("/{ride_id}/join", response_model=ParticipantResponse)
async def join_ride(
    ride_id: UUID,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Join a scheduled ride as a participant."""
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")

    p_res = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.user_id == current_user.id
        )
    )
    existing_p = p_res.scalar_one_or_none()

    if existing_p:
        if existing_p.status == "joined":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Already joined this ride")
        existing_p.status = "joined"
        participant = existing_p
    else:
        participant = RideParticipant(
            ride_id=ride_id,
            user_id=current_user.id,
            role="rider",
            status="joined"
        )
        db.add(participant)

    await db.commit()
    await db.refresh(participant)

    return ParticipantResponse(
        id=participant.id,
        ride_id=participant.ride_id,
        user_id=participant.user_id,
        role=participant.role,
        status=participant.status,
        joined_at=participant.joined_at,
        full_name=current_user.full_name,
        email=current_user.email
    )


@router.post("/{ride_id}/leave", status_code=status.HTTP_200_OK)
async def leave_ride(
    ride_id: UUID,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Leave a ride."""
    p_res = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.user_id == current_user.id,
            RideParticipant.status == "joined"
        )
    )
    participant = p_res.scalar_one_or_none()
    if not participant:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You are not an active participant in this ride")

    participant.status = "left"
    await db.commit()
    return {"message": "Successfully left the ride", "ride_id": ride_id}


@router.get("/{ride_id}/participants", response_model=List[ParticipantResponse])
async def list_participants(
    ride_id: UUID,
    db: AsyncSession = Depends(get_db)
):
    """List all participants of a ride."""
    result = await db.execute(select(Ride).where(Ride.id == ride_id))
    ride = result.scalar_one_or_none()
    if not ride:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ride not found")

    participants_res = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.status == "joined"
        )
    )
    participants = participants_res.scalars().all()

    return [
        ParticipantResponse(
            id=p.id,
            ride_id=p.ride_id,
            user_id=p.user_id,
            role=p.role,
            status=p.status,
            joined_at=p.joined_at,
            full_name=p.user.full_name if p.user else None,
            email=p.user.email if p.user else None
        ) for p in participants
    ]


@router.patch("/{ride_id}/participants/{target_user_id}/role", response_model=ParticipantResponse)
async def update_participant_role(
    ride_id: UUID,
    target_user_id: UUID,
    payload: ParticipantRoleUpdate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    """Update participant role (leader, co_leader, sweeper, rider) - Leader only."""
    # Verify current user is leader
    leader_res = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.user_id == current_user.id,
            RideParticipant.role == "leader",
            RideParticipant.status == "joined"
        )
    )
    if not leader_res.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only ride leader can assign participant roles")

    valid_roles = ["leader", "co_leader", "sweeper", "rider"]
    if payload.role not in valid_roles:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Role must be one of {valid_roles}")

    p_res = await db.execute(
        select(RideParticipant).where(
            RideParticipant.ride_id == ride_id,
            RideParticipant.user_id == target_user_id,
            RideParticipant.status == "joined"
        )
    )
    target_participant = p_res.scalar_one_or_none()
    if not target_participant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Participant not found in this ride")

    target_participant.role = payload.role
    await db.commit()
    await db.refresh(target_participant)

    return ParticipantResponse(
        id=target_participant.id,
        ride_id=target_participant.ride_id,
        user_id=target_participant.user_id,
        role=target_participant.role,
        status=target_participant.status,
        joined_at=target_participant.joined_at,
        full_name=target_participant.user.full_name if target_participant.user else None,
        email=target_participant.user.email if target_participant.user else None
    )

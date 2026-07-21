from uuid import UUID
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update

from app.core.dependencies import get_db, get_current_active_user
from app.core.security import verify_password, get_password_hash
from app.modules.users.models import User, Motorcycle, EmergencyContact
from app.modules.users.schemas import (
    UserResponse,
    UserUpdate,
    UserChangePassword,
    MotorcycleCreate,
    MotorcycleUpdate,
    MotorcycleResponse,
    EmergencyContactCreate,
    EmergencyContactUpdate,
    EmergencyContactResponse,
)

router = APIRouter(prefix="/users", tags=["Users"])

# --- User Profile Endpoints ---

@router.get("/me", response_model=UserResponse)
async def get_my_profile(current_user: User = Depends(get_current_active_user)):
    return UserResponse.model_validate(current_user)


@router.patch("/me", response_model=UserResponse)
async def update_my_profile(
    user_update: UserUpdate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    if user_update.full_name is not None:
        current_user.full_name = user_update.full_name
    if user_update.phone_number is not None:
        current_user.phone_number = user_update.phone_number
    if user_update.avatar_url is not None:
        current_user.avatar_url = user_update.avatar_url

    await db.commit()
    await db.refresh(current_user)
    return UserResponse.model_validate(current_user)


@router.post("/me/change-password", status_code=status.HTTP_200_OK)
async def change_password(
    payload: UserChangePassword,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect."
        )
    current_user.hashed_password = get_password_hash(payload.new_password)
    await db.commit()
    return {"message": "Password changed successfully."}


# --- Motorcycle Management Endpoints ---

@router.get("/me/motorcycles", response_model=List[MotorcycleResponse])
async def list_my_motorcycles(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    result = await db.execute(
        select(Motorcycle).where(Motorcycle.user_id == current_user.id).order_by(Motorcycle.created_at.desc())
    )
    bikes = result.scalars().all()
    return [MotorcycleResponse.model_validate(b) for b in bikes]


@router.post("/me/motorcycles", response_model=MotorcycleResponse, status_code=status.HTTP_201_CREATED)
async def add_motorcycle(
    moto_in: MotorcycleCreate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    if moto_in.is_primary:
        # Unset other primary bikes
        await db.execute(
            update(Motorcycle)
            .where(Motorcycle.user_id == current_user.id)
            .values(is_primary=False)
        )

    bike = Motorcycle(
        user_id=current_user.id,
        make=moto_in.make,
        model=moto_in.model,
        year=moto_in.year,
        license_plate=moto_in.license_plate,
        color=moto_in.color,
        engine_cc=moto_in.engine_cc,
        is_primary=moto_in.is_primary
    )
    db.add(bike)
    await db.commit()
    await db.refresh(bike)
    return MotorcycleResponse.model_validate(bike)


@router.put("/me/motorcycles/{motorcycle_id}", response_model=MotorcycleResponse)
async def update_motorcycle(
    motorcycle_id: UUID,
    moto_update: MotorcycleUpdate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    result = await db.execute(
        select(Motorcycle).where(Motorcycle.id == motorcycle_id, Motorcycle.user_id == current_user.id)
    )
    bike = result.scalar_one_or_none()

    if not bike:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Motorcycle not found.")

    if moto_update.is_primary is True:
        await db.execute(
            update(Motorcycle)
            .where(Motorcycle.user_id == current_user.id)
            .values(is_primary=False)
        )

    update_data = moto_update.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(bike, field, value)

    await db.commit()
    await db.refresh(bike)
    return MotorcycleResponse.model_validate(bike)


@router.delete("/me/motorcycles/{motorcycle_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_motorcycle(
    motorcycle_id: UUID,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    result = await db.execute(
        select(Motorcycle).where(Motorcycle.id == motorcycle_id, Motorcycle.user_id == current_user.id)
    )
    bike = result.scalar_one_or_none()

    if not bike:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Motorcycle not found.")

    await db.delete(bike)
    await db.commit()
    return None


# --- Emergency Contacts Management Endpoints ---

@router.get("/me/emergency-contacts", response_model=List[EmergencyContactResponse])
async def list_emergency_contacts(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    result = await db.execute(
        select(EmergencyContact).where(EmergencyContact.user_id == current_user.id).order_by(EmergencyContact.created_at.desc())
    )
    contacts = result.scalars().all()
    return [EmergencyContactResponse.model_validate(c) for c in contacts]


@router.post("/me/emergency-contacts", response_model=EmergencyContactResponse, status_code=status.HTTP_201_CREATED)
async def add_emergency_contact(
    contact_in: EmergencyContactCreate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    contact = EmergencyContact(
        user_id=current_user.id,
        name=contact_in.name,
        relationship=contact_in.relationship,
        phone_number=contact_in.phone_number
    )
    db.add(contact)
    await db.commit()
    await db.refresh(contact)
    return EmergencyContactResponse.model_validate(contact)


@router.put("/me/emergency-contacts/{contact_id}", response_model=EmergencyContactResponse)
async def update_emergency_contact(
    contact_id: UUID,
    contact_update: EmergencyContactUpdate,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    result = await db.execute(
        select(EmergencyContact).where(EmergencyContact.id == contact_id, EmergencyContact.user_id == current_user.id)
    )
    contact = result.scalar_one_or_none()

    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Emergency contact not found.")

    update_data = contact_update.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(contact, field, value)

    await db.commit()
    await db.refresh(contact)
    return EmergencyContactResponse.model_validate(contact)


@router.delete("/me/emergency-contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_emergency_contact(
    contact_id: UUID,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db)
):
    result = await db.execute(
        select(EmergencyContact).where(EmergencyContact.id == contact_id, EmergencyContact.user_id == current_user.id)
    )
    contact = result.scalar_one_or_none()

    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Emergency contact not found.")

    await db.delete(contact)
    await db.commit()
    return None

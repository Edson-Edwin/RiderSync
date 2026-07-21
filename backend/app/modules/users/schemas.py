from uuid import UUID
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, EmailStr, Field, ConfigDict

# --- Motorcycle Schemas ---
class MotorcycleBase(BaseModel):
    make: str = Field(..., json_schema_extra={"example": "Yamaha"})
    model: str = Field(..., json_schema_extra={"example": "YZF-R1"})
    year: Optional[int] = Field(None, json_schema_extra={"example": 2023})
    license_plate: Optional[str] = Field(None, json_schema_extra={"example": "XYZ-1234"})
    color: Optional[str] = Field(None, json_schema_extra={"example": "Blue"})
    engine_cc: Optional[int] = Field(None, json_schema_extra={"example": 998})
    is_primary: bool = True

class MotorcycleCreate(MotorcycleBase):
    pass

class MotorcycleUpdate(BaseModel):
    make: Optional[str] = None
    model: Optional[str] = None
    year: Optional[int] = None
    license_plate: Optional[str] = None
    color: Optional[str] = None
    engine_cc: Optional[int] = None
    is_primary: Optional[bool] = None

class MotorcycleResponse(MotorcycleBase):
    id: UUID
    user_id: UUID
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# --- Emergency Contact Schemas ---
class EmergencyContactBase(BaseModel):
    name: str = Field(..., json_schema_extra={"example": "Jane Doe"})
    relationship: str = Field(..., json_schema_extra={"example": "Spouse"})
    phone_number: str = Field(..., json_schema_extra={"example": "+1234567890"})

class EmergencyContactCreate(EmergencyContactBase):
    pass

class EmergencyContactUpdate(BaseModel):
    name: Optional[str] = None
    relationship: Optional[str] = None
    phone_number: Optional[str] = None

class EmergencyContactResponse(EmergencyContactBase):
    id: UUID
    user_id: UUID
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# --- User Schemas ---
class UserBase(BaseModel):
    email: EmailStr
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    avatar_url: Optional[str] = None

class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    avatar_url: Optional[str] = None

class UserChangePassword(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=6)

class UserResponse(UserBase):
    id: UUID
    is_active: bool
    is_verified: bool
    created_at: datetime
    updated_at: datetime
    motorcycles: List[MotorcycleResponse] = []
    emergency_contacts: List[EmergencyContactResponse] = []

    model_config = ConfigDict(from_attributes=True)

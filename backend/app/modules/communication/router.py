from fastapi import APIRouter

router = APIRouter(prefix="/communication", tags=["Communication"])

@router.get("/messages/{ride_id}")
async def get_ride_messages(ride_id: str):
    return {"ride_id": ride_id, "messages": []}

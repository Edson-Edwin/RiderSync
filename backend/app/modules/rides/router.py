from fastapi import APIRouter

router = APIRouter(prefix="/rides", tags=["Rides"])

@router.get("/")
async def list_rides():
    return {"rides": []}

@router.post("/")
async def create_ride():
    return {"message": "Create ride endpoint"}

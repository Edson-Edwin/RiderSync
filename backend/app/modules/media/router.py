from fastapi import APIRouter

router = APIRouter(prefix="/media", tags=["Media"])

@router.post("/upload")
async def upload_file():
    return {"message": "Media upload endpoint"}

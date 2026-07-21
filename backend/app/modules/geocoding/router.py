from fastapi import APIRouter, Query, HTTPException, status
from app.modules.geocoding.schemas import GeocodeSearchResponse, GeocodeItem
from app.modules.geocoding.client import GeocodingClient

router = APIRouter(prefix="/geocoding", tags=["Geocoding Engine"])
geocoding_client = GeocodingClient()

@router.get("/search", response_model=GeocodeSearchResponse)
async def search_address(q: str = Query(..., min_length=2, description="Search query address or place name"), limit: int = Query(5, ge=1, le=20)):
    return await geocoding_client.search(query=q, limit=limit)

@router.get("/reverse", response_model=GeocodeItem)
async def reverse_geocode(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180)):
    return await geocoding_client.reverse(lat=lat, lon=lon)

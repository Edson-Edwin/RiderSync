from typing import List, Optional
from pydantic import BaseModel, Field

class GeocodeItem(BaseModel):
    name: str
    country: Optional[str] = None
    city: Optional[str] = None
    postcode: Optional[str] = None
    street: Optional[str] = None
    category: Optional[str] = "landmark"
    latitude: float
    longitude: float

class GeocodeSearchResponse(BaseModel):
    query: str
    results: List[GeocodeItem]
    engine: str = "Photon Elasticsearch (OSM PostGIS)"

class ReverseGeocodeRequest(BaseModel):
    latitude: float = Field(..., json_schema_extra={"example": 37.7749})
    longitude: float = Field(..., json_schema_extra={"example": -122.4194})

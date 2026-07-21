from typing import List, Optional
from pydantic import BaseModel, Field

class Waypoint(BaseModel):
    latitude: float = Field(..., json_schema_extra={"example": 37.7749})
    longitude: float = Field(..., json_schema_extra={"example": -122.4194})

class RouteRequest(BaseModel):
    waypoints: List[Waypoint] = Field(..., min_length=2)
    vehicle_profile: str = Field("motorcycle", json_schema_extra={"example": "motorcycle"})
    calc_points: bool = True

class RouteInstruction(BaseModel):
    text: str
    distance_meters: float
    time_seconds: int

class GeoJSONGeometry(BaseModel):
    type: str = "LineString"
    coordinates: List[List[float]]  # List of [lon, lat] pairs for MapLibre GL JS

class RouteResponse(BaseModel):
    distance_meters: float
    duration_seconds: int
    eta_formatted: str
    vehicle_profile: str
    geometry: GeoJSONGeometry
    instructions: List[RouteInstruction] = []
    engine: str = "GraphHopper (OSM PostGIS)"

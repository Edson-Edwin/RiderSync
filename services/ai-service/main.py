from fastapi import FastAPI, HTTPException
from math import cos, radians, sin
from pydantic import BaseModel, Field, model_validator
from typing import List, Optional
import os

app = FastAPI(
    title="RiderSync AI & Analytics Microservice",
    description="Orders intermediate stops by geographic proximity and calculates a heuristic summary of ride inputs.",
    version="1.0.0"
)

class RoutePoint(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    location_name: Optional[str] = None

class RouteOptimizationRequest(BaseModel):
    waypoints: List[RoutePoint] = Field(max_length=100)
    prefer_scenic: bool = True
    avoid_highways: bool = False
    region: Optional[str] = "IN"  # IN for India regional presets

class SafetyScoreRequest(BaseModel):
    average_speed_kmh: float = Field(ge=0, allow_inf_nan=False)
    max_speed_kmh: float = Field(ge=0, allow_inf_nan=False)
    hard_braking_count: int = Field(ge=0)
    rapid_acceleration_count: int = Field(ge=0)
    night_riding: bool = False
    region: Optional[str] = "IN"  # IN for India regional limits

    @model_validator(mode="after")
    def validate_speeds(self):
        if self.average_speed_kmh > self.max_speed_kmh:
            raise ValueError("average_speed_kmh must be at most max_speed_kmh")
        return self


def distance_key(origin, point):
    """Haversine term; monotonic with great-circle distance, including at the date line."""
    dlat = radians(point.latitude - origin.latitude)
    dlon = radians(point.longitude - origin.longitude)
    return sin(dlat / 2) ** 2 + cos(radians(origin.latitude)) * cos(radians(point.latitude)) * sin(dlon / 2) ** 2


@app.get("/health")
def health_check():
    return {"status": "UP", "service": "ai-service", "region": "India-Optimized"}

@app.post("/api/v1/ai/optimize-route")
def optimize_route(request: RouteOptimizationRequest):
    if len(request.waypoints) < 2:
        raise HTTPException(status_code=400, detail="At least 2 waypoints required for route optimization")

    remaining = list(request.waypoints[1:-1])
    optimized = [request.waypoints[0]]
    while remaining:
        closest = min(range(len(remaining)), key=lambda i: distance_key(optimized[-1], remaining[i]))
        optimized.append(remaining.pop(closest))
    optimized.append(request.waypoints[-1])
    unapplied = [name for name in ("prefer_scenic", "avoid_highways") if getattr(request, name)]

    return {
        "status": "success",
        "region": request.region,
        "optimized_waypoints": optimized,
        "method": "nearest_waypoint_by_geographic_distance",
        "unapplied_preferences": unapplied,
        "recommendation": "Stops are ordered by geographic proximity. Road types and traffic are unavailable."
    }

@app.post("/api/v1/ai/safety-score")
def calculate_safety_score(request: SafetyScoreRequest):
    base_score = 100.0
    
    # Model thresholds in km/h; road-specific limits are unavailable.
    speed_limit = 100.0 if request.region == "IN" else 120.0
    
    if request.max_speed_kmh > speed_limit:
        base_score -= (request.max_speed_kmh - speed_limit) * 0.5
    
    base_score -= request.hard_braking_count * 4.0
    base_score -= request.rapid_acceleration_count * 3.0
    
    if request.night_riding:
        base_score -= 5.0
        
    final_score = max(0.0, min(100.0, base_score))
    
    risk_level = "LOW"
    if final_score < 60.0:
        risk_level = "HIGH"
    elif final_score < 80.0:
        risk_level = "MEDIUM"

    feedback_list = [
        f"Speed exceeded the scoring threshold ({speed_limit} km/h)" if request.max_speed_kmh > speed_limit else "Speed within the scoring threshold",
        "Frequent sudden braking" if request.hard_braking_count > 3 else "Smooth braking profile"
    ]
    if request.night_riding and request.region == "IN":
        feedback_list.append("Night riding on Indian highways requires extra caution due to unlit hazards.")

    return {
        "method": "ride_input_heuristic",
        "safety_score": round(final_score, 1),
        "risk_level": risk_level,
        "region": request.region,
        "feedback": feedback_list
    }

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8086))
    uvicorn.run(app, host="0.0.0.0", port=port)

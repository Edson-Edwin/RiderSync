from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from typing import List, Optional
import os

app = FastAPI(
    title="RiderSync AI & Analytics Microservice",
    description="Provides AI-driven route optimization, group safety scoring, and rider behavior risk analytics.",
    version="1.0.0"
)

class RoutePoint(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    location_name: Optional[str] = Field(default=None, max_length=256)

class RouteOptimizationRequest(BaseModel):
    waypoints: List[RoutePoint] = Field(max_length=256)
    prefer_scenic: bool = True
    avoid_highways: bool = False
    region: Optional[str] = Field(default="IN", max_length=16)  # IN for India regional presets

class SafetyScoreRequest(BaseModel):
    average_speed_kmh: float = Field(ge=0, allow_inf_nan=False)
    max_speed_kmh: float = Field(ge=0, allow_inf_nan=False)
    hard_braking_count: int = Field(ge=0, le=2147483647)
    rapid_acceleration_count: int = Field(ge=0, le=2147483647)
    night_riding: bool = False
    region: Optional[str] = Field(default="IN", max_length=16)  # IN for India regional limits

@app.get("/health")
def health_check():
    return {"status": "UP", "service": "ai-service", "region": "India-Optimized"}

@app.post("/api/v1/ai/optimize-route")
def optimize_route(request: RouteOptimizationRequest):
    if len(request.waypoints) < 2:
        raise HTTPException(status_code=400, detail="At least 2 waypoints required for route optimization")

    optimized = sorted(request.waypoints, key=lambda wp: (wp.latitude, wp.longitude))
    recommendation = "Waypoints sorted by coordinates. Verify road access, travel time and route preferences with a routing provider."

    return {
        "status": "success",
        "region": request.region,
        "optimized_waypoints": optimized,
        "recommendation": recommendation
    }

@app.post("/api/v1/ai/safety-score")
def calculate_safety_score(request: SafetyScoreRequest):
    base_score = 100.0

    # A scoring parameter only. Posted speed limits vary by road.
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
        feedback_list.append("Night riding contributed to this score.")

    return {
        "safety_score": round(final_score, 1),
        "method": "heuristic",
        "risk_level": risk_level,
        "region": request.region,
        "feedback": feedback_list
    }

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8086))
    uvicorn.run(app, host="0.0.0.0", port=port)

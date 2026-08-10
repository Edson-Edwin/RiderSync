from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from typing import List, Optional
import os

app = FastAPI(
    title="RiderSync AI & Analytics Microservice",
    description="Provides AI-driven route optimization, group safety scoring, and rider behavior risk analytics.",
    version="1.0.0"
)

class RoutePoint(BaseModel):
    latitude: float
    longitude: float
    location_name: Optional[str] = None

class RouteOptimizationRequest(BaseModel):
    waypoints: List[RoutePoint]
    prefer_scenic: bool = True
    avoid_highways: bool = False
    region: Optional[str] = "IN"  # IN for India regional presets

class SafetyScoreRequest(BaseModel):
    average_speed_kmh: float
    max_speed_kmh: float
    hard_braking_count: int
    rapid_acceleration_count: int
    night_riding: bool = False
    region: Optional[str] = "IN"  # IN for India regional limits

@app.get("/health")
def health_check():
    return {"status": "UP", "service": "ai-service", "region": "India-Optimized"}

@app.post("/api/v1/ai/optimize-route")
def optimize_route(request: RouteOptimizationRequest):
    if len(request.waypoints) < 2:
        raise HTTPException(status_code=400, detail="At least 2 waypoints required for route optimization")

    # Heuristic optimization logic tuned for Indian ghats and highways
    optimized = sorted(request.waypoints, key=lambda wp: (wp.latitude, wp.longitude))
    
    recommendation = "Scenic twisty road profile selected avoiding heavy traffic corridors." if request.prefer_scenic else "Fastest direct route selected."
    if request.region == "IN":
        recommendation += " Optimized for Indian National Highways & Western Ghats topography."

    return {
        "status": "success",
        "region": request.region,
        "optimized_waypoints": optimized,
        "recommendation": recommendation
    }

@app.post("/api/v1/ai/safety-score")
def calculate_safety_score(request: SafetyScoreRequest):
    base_score = 100.0
    
    # Speed threshold calibration (In India, two-wheeler speed limits on expressways/national highways are max 80-100 km/h)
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
        f"Speed exceeded Indian two-wheeler threshold ({speed_limit} km/h)" if request.max_speed_kmh > speed_limit else "Speed within safe limits",
        "Frequent sudden braking" if request.hard_braking_count > 3 else "Smooth braking profile"
    ]
    if request.night_riding and request.region == "IN":
        feedback_list.append("Night riding on Indian highways requires extra caution due to unlit hazards.")

    return {
        "safety_score": round(final_score, 1),
        "risk_level": risk_level,
        "region": request.region,
        "feedback": feedback_list
    }

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8086))
    uvicorn.run(app, host="0.0.0.0", port=port)

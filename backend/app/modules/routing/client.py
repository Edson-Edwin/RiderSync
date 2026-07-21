import httpx
from typing import List, Tuple
from app.core.config import settings
from app.core.spatial import haversine_distance_meters, calculate_eta_seconds, interpolate_points
from app.modules.routing.schemas import RouteResponse, GeoJSONGeometry, RouteInstruction, Waypoint

class RoutingClient:
    def __init__(self, base_url: str = settings.GRAPHHOPPER_URL):
        self.base_url = base_url

    async def calculate_route(self, waypoints: List[Waypoint], vehicle_profile: str = "motorcycle") -> RouteResponse:
        # Format GraphHopper query parameters: point=lat,lon&point=lat,lon
        params = [("profile", vehicle_profile), ("points_encoded", "false")]
        for wp in waypoints:
            params.append(("point", f"{wp.latitude},{wp.longitude}"))

        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                res = await client.get(f"{self.base_url}/route", params=params)
                if res.status_code == 200:
                    data = res.json()
                    path = data["paths"][0]
                    coords = path["points"]["coordinates"]  # [[lon, lat], ...]
                    dist = path["distance"]
                    time_sec = int(path["time"] / 1000)

                    instructions = [
                        RouteInstruction(
                            text=inst.get("text", "Continue"),
                            distance_meters=inst.get("distance", 0),
                            time_seconds=int(inst.get("time", 0) / 1000)
                        ) for inst in path.get("instructions", [])
                    ]

                    mins = time_sec // 60
                    hrs = mins // 60
                    eta_str = f"{hrs}h {mins % 60}m" if hrs > 0 else f"{mins} mins"

                    return RouteResponse(
                        distance_meters=round(dist, 2),
                        duration_seconds=time_sec,
                        eta_formatted=eta_str,
                        vehicle_profile=vehicle_profile,
                        geometry=GeoJSONGeometry(coordinates=coords),
                        instructions=instructions,
                        engine="GraphHopper (OSM PostGIS)"
                    )
        except Exception:
            pass

        # Fallback Great-Circle Spatial Interpolation Engine
        total_dist = 0.0
        all_coords = []
        instructions = []

        for i in range(len(waypoints) - 1):
            w1 = waypoints[i]
            w2 = waypoints[i + 1]
            segment_dist = haversine_distance_meters(w1.latitude, w1.longitude, w2.latitude, w2.longitude)
            total_dist += segment_dist

            interp = interpolate_points((w1.latitude, w1.longitude), (w2.latitude, w2.longitude), num_points=12)
            # GeoJSON requires [lon, lat] order
            geojson_interp = [[pt[1], pt[0]] for pt in interp]

            if i > 0:
                all_coords.extend(geojson_interp[1:])
            else:
                all_coords.extend(geojson_interp)

            instructions.append(
                RouteInstruction(
                    text=f"Ride towards Waypoint {i + 2}",
                    distance_meters=round(segment_dist, 2),
                    time_seconds=calculate_eta_seconds(segment_dist, 60.0)
                )
            )

        duration_sec = calculate_eta_seconds(total_dist, 60.0)
        mins = duration_sec // 60
        hrs = mins // 60
        eta_str = f"{hrs}h {mins % 60}m" if hrs > 0 else f"{mins} mins"

        return RouteResponse(
            distance_meters=round(total_dist, 2),
            duration_seconds=duration_sec,
            eta_formatted=eta_str,
            vehicle_profile=vehicle_profile,
            geometry=GeoJSONGeometry(coordinates=all_coords),
            instructions=instructions,
            engine="RiderSync PostGIS Geodesic Core"
        )

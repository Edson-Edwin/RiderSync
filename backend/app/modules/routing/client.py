import httpx
from typing import List, Tuple
from app.core.config import settings
from app.core.spatial import haversine_distance_meters, calculate_eta_seconds, interpolate_points
from app.modules.routing.schemas import RouteResponse, GeoJSONGeometry, RouteInstruction, Waypoint

class RoutingClient:
    def __init__(self, base_url: str = settings.GRAPHHOPPER_URL):
        self.base_url = base_url

    async def calculate_route(self, waypoints: List[Waypoint], vehicle_profile: str = "motorcycle") -> RouteResponse:
        # 1. Try Local GraphHopper Routing Engine (http://localhost:8989)
        try:
            params = [("profile", vehicle_profile), ("points_encoded", "false")]
            for wp in waypoints:
                params.append(("point", f"{wp.latitude},{wp.longitude}"))

            async with httpx.AsyncClient(timeout=4.0) as client:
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
                        engine="GraphHopper Local OSM Engine"
                    )
        except Exception:
            pass

        # 2. Try OpenStreetMap OSRM Public Road-Routing Engine (Road-following polyline & real turns)
        try:
            # Format: lon1,lat1;lon2,lat2
            pts_str = ";".join([f"{wp.longitude},{wp.latitude}" for wp in waypoints])
            osrm_url = f"https://router.project-osrm.org/route/v1/driving/{pts_str}?overview=full&geometries=geojson&steps=true"

            async with httpx.AsyncClient(timeout=6.0) as client:
                res = await client.get(osrm_url)
                if res.status_code == 200:
                    data = res.json()
                    if data.get("code") == "Ok" and len(data.get("routes", [])) > 0:
                        route = data["routes"][0]
                        coords = route["geometry"]["coordinates"]  # [[lon, lat], ...]
                        dist = route["distance"]
                        time_sec = int(route["duration"])

                        instructions = []
                        for leg in route.get("legs", []):
                            for step in leg.get("steps", []):
                                name = step.get("name", "")
                                maneuver_type = step.get("maneuver", {}).get("type", "turn")
                                modifier = step.get("maneuver", {}).get("modifier", "")

                                text = f"{maneuver_type.capitalize()} {modifier} onto {name}" if name else f"{maneuver_type.capitalize()} {modifier}".strip()
                                if not text or text == "Turn":
                                    text = "Continue on road"

                                instructions.append(
                                    RouteInstruction(
                                        text=text,
                                        distance_meters=round(step.get("distance", 0), 1),
                                        time_seconds=int(step.get("duration", 0))
                                    )
                                )

                        mins = time_sec // 60
                        hrs = mins // 60
                        eta_str = f"{hrs}h {mins % 60}m" if hrs > 0 else f"{mins} mins"

                        return RouteResponse(
                            distance_meters=round(dist, 2),
                            duration_seconds=time_sec,
                            eta_formatted=eta_str,
                            vehicle_profile=vehicle_profile,
                            geometry=GeoJSONGeometry(coordinates=coords),
                            instructions=instructions if instructions else [RouteInstruction(text="Follow road network to destination", distance_meters=dist, time_seconds=time_sec)],
                            engine="OpenStreetMap OSRM Road Engine"
                        )
        except Exception:
            pass

        # 3. Fallback Great-Circle Geodesic Straight-Line Interpolator
        total_dist = 0.0
        all_coords = []
        instructions = []

        for i in range(len(waypoints) - 1):
            w1 = waypoints[i]
            w2 = waypoints[i + 1]
            segment_dist = haversine_distance_meters(w1.latitude, w1.longitude, w2.latitude, w2.longitude)
            total_dist += segment_dist

            interp = interpolate_points((w1.latitude, w1.longitude), (w2.latitude, w2.longitude), num_points=12)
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

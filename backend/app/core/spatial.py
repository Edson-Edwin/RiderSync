import math
from typing import List, Tuple

def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculates great-circle distance between two points in meters."""
    R = 6371000.0  # Earth radius in meters
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = math.sin(delta_phi / 2.0) ** 2 + \
        math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))

    return R * c

def calculate_eta_seconds(distance_meters: float, speed_kmh: float = 60.0) -> int:
    """Estimates trip duration in seconds given distance and average speed."""
    speed_mps = (speed_kmh * 1000.0) / 3600.0
    if speed_mps <= 0:
        return 0
    return int(distance_meters / speed_mps)

def interpolate_points(start: Tuple[float, float], end: Tuple[float, float], num_points: int = 10) -> List[List[float]]:
    """Interpolates coordinates between start and end for smooth route rendering."""
    lat1, lon1 = start
    lat2, lon2 = end
    points = []
    for i in range(num_points + 1):
        t = i / float(num_points)
        lat = lat1 + (lat2 - lat1) * t
        lon = lon1 + (lon2 - lon1) * t
        points.append([round(lat, 6), round(lon, 6)])
    return points

def point_to_segment_distance_meters(p_lat: float, p_lon: float, a_lat: float, a_lon: float, b_lat: float, b_lon: float) -> float:
    """Calculates minimum distance in meters from point P to line segment AB."""
    # Convert lat/lon to approximate planar meters relative to point A
    cos_lat = math.cos(math.radians(a_lat))
    meters_per_deg_lat = 111000.0
    meters_per_deg_lon = 111000.0 * cos_lat

    px = (p_lon - a_lon) * meters_per_deg_lon
    py = (p_lat - a_lat) * meters_per_deg_lat

    bx = (b_lon - a_lon) * meters_per_deg_lon
    by = (b_lat - a_lat) * meters_per_deg_lat

    ab_sq = bx * bx + by * by
    if ab_sq == 0:
        return haversine_distance_meters(p_lat, p_lon, a_lat, a_lon)

    # Project point P onto line segment AB: t = dot(P, AB) / |AB|^2
    t = max(0.0, min(1.0, (px * bx + py * by) / ab_sq))

    # Nearest point C on segment
    c_lon = a_lon + (t * bx) / meters_per_deg_lon
    c_lat = a_lat + (t * by) / meters_per_deg_lat

    return haversine_distance_meters(p_lat, p_lon, c_lat, c_lon)

def min_distance_to_route_meters(rider_lat: float, rider_lon: float, route_coordinates: List[List[float]]) -> float:
    """
    Calculates the minimum distance in meters from rider position (lat, lon)
    to any line segment of a route polyline specified as GeoJSON [[lon, lat], ...].
    """
    if not route_coordinates or len(route_coordinates) < 2:
        return 0.0

    min_dist = float("inf")
    for i in range(len(route_coordinates) - 1):
        pt1 = route_coordinates[i]
        pt2 = route_coordinates[i + 1]
        a_lon, a_lat = pt1[0], pt1[1]
        b_lon, b_lat = pt2[0], pt2[1]

        dist = point_to_segment_distance_meters(rider_lat, rider_lon, a_lat, a_lon, b_lat, b_lon)
        if dist < min_dist:
            min_dist = dist

    return min_dist if min_dist != float("inf") else 0.0

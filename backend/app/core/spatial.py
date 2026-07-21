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

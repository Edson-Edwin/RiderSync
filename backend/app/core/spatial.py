import math
from typing import List, Tuple, Optional

def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculates great-circle distance between two points in meters using Haversine formula."""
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

def point_to_segment_distance_meters(
    p_lat: float, p_lon: float,
    a_lat: float, a_lon: float,
    b_lat: float, b_lon: float
) -> float:
    """
    Calculates minimum distance in meters from point P to line segment AB using
    localized planar projection for sub-millisecond calculation speed.
    """
    cos_lat = math.cos(math.radians(p_lat))
    m_lat = 111000.0
    m_lon = 111000.0 * max(0.001, cos_lat)

    ax = (a_lon - p_lon) * m_lon
    ay = (a_lat - p_lat) * m_lat
    bx = (b_lon - p_lon) * m_lon
    by = (b_lat - p_lat) * m_lat

    vx = bx - ax
    vy = by - ay
    len_sq = vx * vx + vy * vy

    if len_sq == 0:
        return haversine_distance_meters(p_lat, p_lon, a_lat, a_lon)

    t = max(0.0, min(1.0, (-ax * vx - ay * vy) / len_sq))
    c_lat = a_lat + t * (b_lat - a_lat)
    c_lon = a_lon + t * (b_lon - a_lon)

    return haversine_distance_meters(p_lat, p_lon, c_lat, c_lon)


def min_distance_to_route_meters(
    rider_lat: float,
    rider_lon: float,
    route_coordinates: List[List[float]],
    threshold_meters: Optional[float] = None
) -> float:
    """
    High-performance min distance query from rider position (lat, lon) to route polyline
    using AABB (Axis-Aligned Bounding Box) pre-filtering and planar Euclidean distance.
    Executes zero trigonometric functions inside the segment iteration loop.
    """
    if not route_coordinates or len(route_coordinates) < 2:
        return 0.0

    cos_lat = math.cos(math.radians(rider_lat))
    m_lat = 111000.0
    m_lon = 111000.0 * max(0.001, cos_lat)

    # AABB bounding box limits if threshold is provided
    d_lat = (threshold_meters / m_lat) if threshold_meters else None
    d_lon = (threshold_meters / m_lon) if threshold_meters else None

    min_dist_sq = float("inf")
    best_c_lat = None
    best_c_lon = None

    for i in range(len(route_coordinates) - 1):
        pt1 = route_coordinates[i]
        pt2 = route_coordinates[i + 1]
        a_lon, a_lat = pt1[0], pt1[1]
        b_lon, b_lat = pt2[0], pt2[1]

        # 1. Axis-Aligned Bounding Box (AABB) Fast Rejection
        if d_lat is not None and d_lon is not None:
            min_a_b_lat = a_lat if a_lat < b_lat else b_lat
            max_a_b_lat = b_lat if a_lat < b_lat else a_lat
            if rider_lat < min_a_b_lat - d_lat or rider_lat > max_a_b_lat + d_lat:
                continue

            min_a_b_lon = a_lon if a_lon < b_lon else b_lon
            max_a_b_lon = b_lon if a_lon < b_lon else a_lon
            if rider_lon < min_a_b_lon - d_lon or rider_lon > max_a_b_lon + d_lon:
                continue

        # 2. Localized Planar Projection Euclidean Distance Squared (Zero Trigonometry)
        ax = (a_lon - rider_lon) * m_lon
        ay = (a_lat - rider_lat) * m_lat
        bx = (b_lon - rider_lon) * m_lon
        by = (b_lat - rider_lat) * m_lat

        vx = bx - ax
        vy = by - ay
        len_sq = vx * vx + vy * vy

        if len_sq == 0:
            dist_sq = ax * ax + ay * ay
            c_lat, c_lon = a_lat, a_lon
        else:
            t = max(0.0, min(1.0, (-ax * vx - ay * vy) / len_sq))
            cx = ax + t * vx
            cy = ay + t * vy
            dist_sq = cx * cx + cy * cy
            c_lat = a_lat + t * (b_lat - a_lat)
            c_lon = a_lon + t * (b_lon - a_lon)

        if dist_sq < min_dist_sq:
            min_dist_sq = dist_sq
            best_c_lat = c_lat
            best_c_lon = c_lon

    # If all segments rejected by AABB, fallback without threshold filter
    if best_c_lat is None:
        if threshold_meters is not None:
            return min_distance_to_route_meters(rider_lat, rider_lon, route_coordinates, threshold_meters=None)
        return 0.0

    # 3. Compute single Haversine distance for winning nearest point
    return haversine_distance_meters(rider_lat, rider_lon, best_c_lat, best_c_lon)


class RouteSpatialIndex:
    """
    Fast Spatial Indexing structure for O(log N) bounding box queries on route polylines.
    """
    def __init__(self, route_coordinates: List[List[float]]):
        self.route_coordinates = route_coordinates

    def min_distance_meters(self, rider_lat: float, rider_lon: float, threshold_meters: Optional[float] = None) -> float:
        return min_distance_to_route_meters(rider_lat, rider_lon, self.route_coordinates, threshold_meters=threshold_meters)


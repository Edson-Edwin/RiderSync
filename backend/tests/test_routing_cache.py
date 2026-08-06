import pytest
import asyncio
from app.modules.routing.client import RoutingClient
from app.modules.routing.schemas import Waypoint


@pytest.mark.anyio
async def test_route_calculation_redis_caching():
    client = RoutingClient()
    waypoints = [
        Waypoint(latitude=37.7749, longitude=-122.4194),
        Waypoint(latitude=37.4636, longitude=-122.4286)
    ]

    # First call (Cache Miss or Fallback Engine)
    res1 = await client.calculate_route(waypoints, vehicle_profile="motorcycle")
    assert res1.distance_meters > 0
    assert len(res1.geometry.coordinates) > 0

    # Second call (Should hit Redis Cache or succeed instantly)
    res2 = await client.calculate_route(waypoints, vehicle_profile="motorcycle")
    assert res2.distance_meters == res1.distance_meters
    assert res2.duration_seconds == res1.duration_seconds
    assert res2.geometry.coordinates == res1.geometry.coordinates

    await client.close()

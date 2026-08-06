import pytest
import os
import sys

root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
scripts_dir = os.path.join(root_dir, "scripts")
if scripts_dir not in sys.path:
    sys.path.insert(0, scripts_dir)

from prewarm_routes import prewarm_popular_routes, POPULAR_MOTORCYCLE_TOURS


@pytest.mark.anyio
async def test_popular_route_prewarming():
    assert len(POPULAR_MOTORCYCLE_TOURS) >= 4
    await prewarm_popular_routes()

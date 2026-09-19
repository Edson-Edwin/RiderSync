#!/usr/bin/env python3
"""
RiderSync Popular Motorcycle Route Cache Pre-Warmer
Phase 4 — Redis Route Pre-Warming Engine
"""

import os
import sys
import asyncio
import logging

# Add backend directory to sys.path
backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend"))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.modules.routing.client import RoutingClient
from app.modules.routing.schemas import Waypoint

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("ridersync.prewarmer")

POPULAR_MOTORCYCLE_TOURS = [
    {
        "name": "Pacific Coast Highway (San Francisco to Half Moon Bay)",
        "profile": "motorcycle",
        "waypoints": [
            Waypoint(latitude=37.7749, longitude=-122.4194),
            Waypoint(latitude=37.4636, longitude=-122.4286),
        ]
    },
    {
        "name": "Tail of the Dragon (Deals Gap)",
        "profile": "motorcycle",
        "waypoints": [
            Waypoint(latitude=35.4665, longitude=-83.9213),
            Waypoint(latitude=35.5186, longitude=-83.9872),
        ]
    },
    {
        "name": "Blue Ridge Parkway Scenic Run",
        "profile": "motorcycle",
        "waypoints": [
            Waypoint(latitude=35.5951, longitude=-82.5515),
            Waypoint(latitude=36.1627, longitude=-81.6748),
        ]
    },
    {
        "name": "Mulholland Highway Coast Cruise",
        "profile": "motorcycle",
        "waypoints": [
            Waypoint(latitude=34.1016, longitude=-118.7904),
            Waypoint(latitude=34.0818, longitude=-118.8475),
        ]
    }
]


async def prewarm_popular_routes():
    """Pre-calculates and caches popular motorcycle routes into Redis."""
    logger.info("🔥 Starting Redis Route Pre-Warming Worker...")
    client = RoutingClient()
    count = 0

    try:
        for route_info in POPULAR_MOTORCYCLE_TOURS:
            name = route_info["name"]
            profile = route_info["profile"]
            waypoints = route_info["waypoints"]

            logger.info(f"⏳ Pre-warming route: '{name}' ({len(waypoints)} waypoints)...")
            res = await client.calculate_route(waypoints, vehicle_profile=profile)
            count += 1
            logger.info(f"✅ Pre-warmed '{name}' -> Distance: {res.distance_meters}m, ETA: {res.eta_formatted}")

        logger.info(f"🎉 Pre-warming complete! Cached {count} popular routes into Redis.")
    finally:
        await client.close()

if __name__ == "__main__":
    asyncio.run(prewarm_popular_routes())

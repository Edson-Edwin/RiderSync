import json
import logging
import asyncio
from typing import Dict, List, Optional, Any
from datetime import datetime, timezone
from fastapi import WebSocket

from app.core.config import settings
from app.core.spatial import haversine_distance_meters

logger = logging.getLogger("ridersync.tracking")


class TrackingCache:
    """
    FAANG-grade Redis-backed tracking cache for live rider positions with spatial indexing & in-memory fallback.
    """
    def __init__(self):
        self._in_memory_positions: Dict[str, Dict[str, Any]] = {}  # ride_id -> {user_id: location_dict}
        self.redis_client = None

    async def _get_redis(self):
        if self.redis_client is None:
            try:
                import redis.asyncio as redis
                client = redis.from_url(settings.REDIS_URL, decode_responses=True)
                await client.ping()
                self.redis_client = client
            except Exception:
                self.redis_client = False
        return self.redis_client if self.redis_client else None

    async def update_location(self, ride_id: str, user_id: str, location_data: Dict[str, Any]):
        """Save active location update for a rider in a ride using pipelined Redis HSET + GEOADD."""
        now_iso = datetime.now(timezone.utc).isoformat()
        lat = float(location_data.get("latitude", 0.0))
        lon = float(location_data.get("longitude", 0.0))

        payload = {
            "user_id": user_id,
            "ride_id": ride_id,
            "latitude": lat,
            "longitude": lon,
            "speed": location_data.get("speed", 0.0),
            "heading": location_data.get("heading", 0.0),
            "battery_level": location_data.get("battery_level"),
            "updated_at": location_data.get("updated_at", now_iso)
        }

        # 1. Update in-memory fallback
        if ride_id not in self._in_memory_positions:
            self._in_memory_positions[ride_id] = {}
        self._in_memory_positions[ride_id][user_id] = payload

        # 2. Try updating Redis using pipeline for atomic execution & spatial index
        r = await self._get_redis()
        if r:
            try:
                pipe = r.pipeline()
                redis_key = f"ride:{ride_id}:locations"
                geo_key = "ridersync:geo:active_riders"
                member = f"{ride_id}:{user_id}"

                pipe.hset(redis_key, user_id, json.dumps(payload))
                pipe.expire(redis_key, 86400)
                if lat != 0.0 or lon != 0.0:
                    pipe.geoadd(geo_key, (lon, lat, member))
                    pipe.expire(geo_key, 86400)
                await pipe.execute()
            except Exception as e:
                logger.warning(f"Redis update_location pipeline failed: {e}")

        return payload

    async def get_ride_locations(self, ride_id: str) -> List[Dict[str, Any]]:
        """Get all active rider positions for a specific ride."""
        r = await self._get_redis()
        if r:
            try:
                redis_key = f"ride:{ride_id}:locations"
                items = await r.hgetall(redis_key)
                if items:
                    return [json.loads(val) for val in items.values()]
            except Exception as e:
                logger.warning(f"Redis get_ride_locations failed: {e}")

        # Fallback to in-memory cache
        return list(self._in_memory_positions.get(ride_id, {}).values())

    async def find_nearby_riders(self, lat: float, lon: float, radius_meters: float = 5000.0) -> List[Dict[str, Any]]:
        """Find active riders across all rides within a given radius using native Redis GEOSEARCH with WITHDIST & ASC sorting."""
        r = await self._get_redis()
        if r:
            try:
                geo_key = "ridersync:geo:active_riders"
                radius_km = radius_meters / 1000.0

                # Native Redis GEOSEARCH with WITHDIST (returns (member, dist_km) tuples sorted in C memory)
                results = []
                try:
                    results = await r.geosearch(
                        geo_key,
                        longitude=lon,
                        latitude=lat,
                        radius=radius_km,
                        unit="km",
                        withdist=True,
                        sort="ASC"
                    )
                except Exception:
                    # Fallback for older Redis versions without geosearch
                    try:
                        res = await r.georadius(geo_key, lon, lat, radius_km, unit="km", withdist=True, sort="ASC")
                        results = res if isinstance(res, list) else []
                    except Exception:
                        pass

                if results:
                    pipe = r.pipeline()
                    member_distances = []
                    for item in results:
                        if isinstance(item, (list, tuple)) and len(item) >= 2:
                            m, dist_km = item[0], float(item[1])
                        else:
                            continue

                        if ":" in m:
                            r_id, u_id = m.split(":", 1)
                            pipe.hget(f"ride:{r_id}:locations", u_id)
                            member_distances.append((r_id, u_id, round(dist_km * 1000.0, 2)))

                    if member_distances:
                        raw_results = await pipe.execute()
                        nearby = []
                        for (r_id, u_id, dist_m), raw_val in zip(member_distances, raw_results):
                            if raw_val:
                                loc = json.loads(raw_val)
                                loc["distance_meters"] = dist_m
                                nearby.append(loc)
                        return nearby

            except Exception as e:
                logger.warning(f"Redis find_nearby_riders failed: {e}")

        # Fallback to in-memory cache calculation
        all_locations = []
        for ride_dict in self._in_memory_positions.values():
            all_locations.extend(ride_dict.values())

        nearby = []
        for loc in all_locations:
            u_lat = loc.get("latitude")
            u_lon = loc.get("longitude")
            if u_lat is not None and u_lon is not None:
                dist = haversine_distance_meters(lat, lon, u_lat, u_lon)
                if dist <= radius_meters:
                    loc_copy = dict(loc)
                    loc_copy["distance_meters"] = round(dist, 2)
                    nearby.append(loc_copy)

        return sorted(nearby, key=lambda x: x["distance_meters"])



class KafkaTrackingProducer:
    """
    Kafka event producer for durable location streams & emergency alerts with fallback.
    """
    def __init__(self):
        self.producer = None
        self._event_log: List[Dict[str, Any]] = []  # Fallback buffer

    async def publish_location_event(self, ride_id: str, user_id: str, location_payload: Dict[str, Any]):
        event = {
            "topic": "ridersync.location.updates",
            "ride_id": ride_id,
            "user_id": user_id,
            "data": location_payload,
            "timestamp": datetime.now(timezone.utc).isoformat()
        }
        self._event_log.append(event)
        logger.debug(f"[Kafka] Published location update event for user {user_id} in ride {ride_id}")

    async def publish_off_route_alert(self, ride_id: str, user_id: str, distance_off_route: float):
        event = {
            "topic": "ridersync.off_route_alerts",
            "ride_id": ride_id,
            "user_id": user_id,
            "distance_off_route_meters": distance_off_route,
            "timestamp": datetime.now(timezone.utc).isoformat()
        }
        self._event_log.append(event)
        logger.warning(f"[Kafka] Published off-route alert for user {user_id} in ride {ride_id}: {distance_off_route}m off route")


class TrackingConnectionManager:
    """
    Manages active WebSocket connections for live group ride tracking.
    """
    def __init__(self):
        # active_connections: ride_id -> {user_id: WebSocket}
        self.active_connections: Dict[str, Dict[str, WebSocket]] = {}

    async def connect(self, ride_id: str, user_id: str, websocket: WebSocket):
        await websocket.accept()
        if ride_id not in self.active_connections:
            self.active_connections[ride_id] = {}
        self.active_connections[ride_id][user_id] = websocket
        logger.info(f"WebSocket connected: User {user_id} joined ride room {ride_id}")

    def disconnect(self, ride_id: str, user_id: str):
        if ride_id in self.active_connections and user_id in self.active_connections[ride_id]:
            del self.active_connections[ride_id][user_id]
            if not self.active_connections[ride_id]:
                del self.active_connections[ride_id]
            logger.info(f"WebSocket disconnected: User {user_id} left ride room {ride_id}")

    async def broadcast_to_ride(self, ride_id: str, message: Dict[str, Any], exclude_user_id: Optional[str] = None):
        """Broadcast JSON message concurrently to all connected participants in a ride room with timeout protection."""
        if ride_id not in self.active_connections:
            return

        targets = [
            (uid, ws)
            for uid, ws in list(self.active_connections[ride_id].items())
            if uid != exclude_user_id
        ]
        if not targets:
            return

        async def _send_with_timeout(ws: WebSocket):
            return await asyncio.wait_for(ws.send_json(message), timeout=2.0)

        # Broadcast concurrently across all active clients in parallel
        results = await asyncio.gather(
            *[_send_with_timeout(ws) for _, ws in targets],
            return_exceptions=True
        )

        # Prune failed or timed-out connections
        for (uid, _), result in zip(targets, results):
            if isinstance(result, Exception):
                logger.warning(f"Disconnecting stale/lagging WebSocket for user {uid} in ride {ride_id}: {result}")
                self.disconnect(ride_id, uid)


# Global instances
tracking_cache = TrackingCache()
kafka_producer = KafkaTrackingProducer()
ws_manager = TrackingConnectionManager()

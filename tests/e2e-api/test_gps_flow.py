from datetime import datetime, timedelta, timezone
from uuid import uuid4


def test_gps_location_update(base_url, rider):
    session, _ = rider
    ride = session.post(f"{base_url}/rides", json={
        "title": "Fixture ride", "privacy": "PRIVATE",
        "scheduled_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
        "waypoints": [{"sequence_order": i + 1, "latitude": 9 + i / 100, "longitude": 76 + i / 100} for i in range(2)],
    }, timeout=20)
    ride.raise_for_status()
    ride_id = ride.json()["id"]
    started = session.post(f"{base_url}/rides/{ride_id}/start", timeout=10)
    started.raise_for_status()
    request_id = str(uuid4())
    sharing_url = f"{base_url}/rides/{ride_id}/group-sharing"
    sharing = session.post(sharing_url, headers={"Idempotency-Key": request_id},
                           json={"request_id": request_id, "duration_minutes": 60}, timeout=10)
    sharing.raise_for_status()
    grant = sharing.json()["grant_id"]
    try:
        point = {"ride_id": ride_id, "latitude": 9, "longitude": 76, "speed_kmh": 0,
                 "heading": 90, "timestamp": datetime.now(timezone.utc).isoformat()}
        posted = session.post(f"{base_url}/ws/broadcast", headers={"X-Ride-Sharing-Grant": grant}, json=point, timeout=10)
        posted.raise_for_status()
        visible = session.get(f"{base_url}/ws/locations", params={"ride_id": ride_id}, timeout=10)
        visible.raise_for_status()
        assert any(row["latitude"] == point["latitude"] and row["longitude"] == point["longitude"]
                   for row in visible.json())
    finally:
        session.delete(f"{sharing_url}/{grant}", timeout=10).raise_for_status()

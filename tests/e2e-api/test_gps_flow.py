import requests
import uuid
import time
import json

def test_gps_location_update(base_url, db_connection):
    unique_email = f"rider_{uuid.uuid4().hex[:8]}@ridersync.com"
    password = "securepassword123"
    
    # Register
    requests.post(f"{base_url}/auth/register", json={"email": unique_email, "password": password, "fullName": "GPS Rider", "phoneNumber": "123"})
    time.sleep(1)
    
    # Get OTP
    cur = db_connection.cursor()
    cur.execute("SELECT payload FROM auth_schema.outbox_events WHERE topic = 'otp.requested' ORDER BY created_at DESC LIMIT 5")
    otp = None
    for row in cur.fetchall():
        payload = json.loads(row[0])
        if payload.get("email") == unique_email:
            otp = payload.get("otp")
            break
            
    # Verify OTP
    requests.post(f"{base_url}/auth/verify-otp", json={"email": unique_email, "otp": otp})
    
    # Login
    login_resp = requests.post(f"{base_url}/auth/login", json={"email": unique_email, "password": password})
    assert login_resp.status_code == 200, "Login failed"
    token = login_resp.json().get("access_token") or login_resp.json().get("token")
    headers = {"Authorization": f"Bearer {token}"}
    
    # 1. Create a Ride
    ride_payload = {
        "title": "Weekend Cruise",
        "description": "Mountains",
        "scheduledAt": "2025-10-10T10:00:00Z",
        "startLocationName": "City",
        "waypoints": [
            {
                "sequenceOrder": 1,
                "locationName": "City Center",
                "latitude": 40.7128,
                "longitude": -74.0060
            }
        ]
    }
    ride_resp = requests.post(f"{base_url}/rides", json=ride_payload, headers=headers)
    assert ride_resp.status_code in [200, 201], f"Failed to create ride: {ride_resp.text}"
    
    ride_id = ride_resp.json().get("id") or "123"
    
    # 2. Post a GPS location to the ride
    location_payload = {
        "latitude": 40.7128,
        "longitude": -74.0060,
        "speed_kmh": 60,
        "heading": 90
    }
    loc_resp = requests.post(f"{base_url}/rides/{ride_id}/locations", json=location_payload, headers=headers)
    assert loc_resp.status_code in [200, 201], f"Failed to post GPS location: {loc_resp.text}"

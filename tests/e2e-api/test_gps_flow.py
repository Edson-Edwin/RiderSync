import requests
import uuid

def test_gps_location_update(base_url):
    unique_email = f"rider_{uuid.uuid4().hex[:8]}@ridersync.com"
    password = "securepassword123"
    
    # Register & Login
    requests.post(f"{base_url}/auth/register", json={"email": unique_email, "password": password, "name": "GPS Rider"})
    login_resp = requests.post(f"{base_url}/auth/login", json={"email": unique_email, "password": password})
    assert login_resp.status_code == 200, "Login failed"
    token = login_resp.json().get("access_token") or login_resp.json().get("token")
    headers = {"Authorization": f"Bearer {token}"}
    
    # 1. Create a Ride
    ride_payload = {"name": "Weekend Cruise", "destination": "Mountains"}
    ride_resp = requests.post(f"{base_url}/rides", json=ride_payload, headers=headers)
    assert ride_resp.status_code in [200, 201], "Failed to create ride"
    
    ride_id = ride_resp.json().get("id") or "123"
    
    # 2. Post a GPS location to the ride
    location_payload = {
        "latitude": 40.7128,
        "longitude": -74.0060,
        "speed_kmh": 60,
        "heading": 90
    }
    loc_resp = requests.post(f"{base_url}/rides/{ride_id}/locations", json=location_payload, headers=headers)
    assert loc_resp.status_code in [200, 201], "Failed to post GPS location"

import requests
import uuid
import time
import json

def test_create_and_fetch_rental(base_url, db_connection):
    unique_email = f"owner_{uuid.uuid4().hex[:8]}@ridersync.com"
    password = "securepassword123"
    
    # 1. Register
    register_payload = {"email": unique_email, "password": password, "fullName": "Rental Owner", "phoneNumber": "1234567892"}
    requests.post(f"{base_url}/auth/register", json=register_payload)
    
    time.sleep(1)
    
    cur = db_connection.cursor()
    cur.execute("SELECT payload FROM auth_schema.outbox_events WHERE topic = 'otp.requested' ORDER BY created_at DESC LIMIT 5")
    rows = cur.fetchall()
    
    otp = None
    for row in rows:
        payload = json.loads(row[0])
        if payload.get("email") == unique_email:
            otp = payload.get("otp")
            break
            
    assert otp is not None, "OTP not found"
    
    verify_payload = {"email": unique_email, "otp": otp}
    requests.post(f"{base_url}/auth/verify-otp", json=verify_payload)
    
    login_resp = requests.post(f"{base_url}/auth/login", json={"email": unique_email, "password": password})
    assert login_resp.status_code == 200, f"Failed to login: {login_resp.text}"
    token = login_resp.json().get("access_token") or login_resp.json().get("token")
    headers = {"Authorization": f"Bearer {token}"}
    
    # 2. Create a rental listing
    rental_payload = {
        "bikeTitle": "Yamaha R15",
        "description": "Sport bike for weekend rides",
        "dailyPrice": 50.0,
        "latitude": 40.7128,
        "longitude": -74.0060,
        "make": "Yamaha",
        "model": "R15",
        "year": 2021,
        "displacementCc": 150
    }
    create_resp = requests.post(f"{base_url}/rent/bikes", json=rental_payload, headers=headers)
    assert create_resp.status_code in [200, 201], f"Failed to create rental: {create_resp.text}"
    
    # 3. Fetch nearby rentals
    nearby_resp = requests.get(f"{base_url}/rent/bikes/nearby?lat=40.7128&lon=-74.0060&radius=5000", headers=headers)
    assert nearby_resp.status_code == 200, f"Failed to fetch nearby rentals: {nearby_resp.text}"
    data = nearby_resp.json()
    assert isinstance(data, list)

import requests
import uuid
import time
import json

def test_user_registration_and_login(base_url, db_connection):
    unique_email = f"test_{uuid.uuid4().hex[:8]}@ridersync.com"
    password = "securepassword123"
    
    # 1. Register a new user
    register_payload = {"email": unique_email, "password": password, "fullName": "Test User", "phoneNumber": "1234567890"}
    resp = requests.post(f"{base_url}/auth/register", json=register_payload)
    assert resp.status_code in [200, 201], f"Registration failed: {resp.text}"

    # Wait a bit for DB commit
    time.sleep(1)

    # 2. Extract OTP from outbox_events
    cur = db_connection.cursor()
    cur.execute("SELECT payload FROM auth_schema.outbox_events WHERE topic = 'otp.requested' ORDER BY created_at DESC LIMIT 5")
    rows = cur.fetchall()
    
    otp = None
    for row in rows:
        payload = json.loads(row[0])
        if payload.get("email") == unique_email:
            otp = payload.get("otp")
            break
            
    assert otp is not None, "OTP not found in outbox events"

    # 3. Verify OTP
    verify_payload = {"email": unique_email, "otp": otp}
    resp = requests.post(f"{base_url}/auth/verify-otp", json=verify_payload)
    assert resp.status_code == 200, f"OTP verification failed: {resp.text}"
    
    # 4. Login
    login_payload = {"email": unique_email, "password": password}
    resp = requests.post(f"{base_url}/auth/login", json=login_payload)
    assert resp.status_code == 200, f"Login failed: {resp.text}"
    
    data = resp.json()
    assert "token" in data or "access_token" in data, "Token not found in login response"

import urllib.request
import json
import uuid
import time
import subprocess

email = f"test_{uuid.uuid4().hex[:8]}@example.com"
password = "Password123!"

# 1. Register
reg_data = json.dumps({
    "email": email,
    "password": password,
    "fullName": "Test User",
    "phoneNumber": "+1234567890",
    "countryCode": "+1",
    "deviceToken": "dummy"
}).encode('utf-8')
req = urllib.request.Request("http://localhost:8000/api/v1/auth/register", data=reg_data, headers={'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req) as response:
        pass
except Exception as e:
    pass

time.sleep(1)

# 2. Verify Email in DB
subprocess.run(f'docker exec roadsync_postgres psql -U roadsync -d auth_db -c "UPDATE auth_schema.users SET is_verified = true WHERE email = \'{email}\';"', shell=True)

# 3. Login
login_data = json.dumps({"email": email, "password": password}).encode('utf-8')
req = urllib.request.Request("http://localhost:8000/api/v1/auth/login", data=login_data, headers={'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req) as response:
        res = json.loads(response.read().decode())
        token = res.get('token')
except Exception as e:
    print("Login Failed", e)
    exit(1)

# 4. Create Ride
ride_data = json.dumps({
    "title": "Test Ride 2",
    "description": "Test",
    "privacy": "PUBLIC",
    "vehicle_profile": "motorcycle",
    "waypoints": [
      {
        "sequenceOrder": 0,
        "locationName": "Start",
        "latitude": 40.7128,
        "longitude": -74.0060,
        "isStopover": True
      },
      {
        "sequenceOrder": 1,
        "locationName": "End",
        "latitude": 40.7306,
        "longitude": -73.9352,
        "isStopover": True
      }
    ]
}).encode('utf-8')
req = urllib.request.Request("http://localhost:8000/api/v1/rides", data=ride_data, headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {token}'})
try:
    with urllib.request.urlopen(req) as response:
        print("Ride Created:", response.read().decode())
except urllib.error.HTTPError as e:
    print("Ride Failed HTTP", e.code, e.read().decode())

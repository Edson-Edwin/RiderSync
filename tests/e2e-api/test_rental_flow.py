import requests
import uuid

def test_create_and_fetch_rental(base_url):
    unique_email = f"owner_{uuid.uuid4().hex[:8]}@ridersync.com"
    password = "securepassword123"
    
    # 1. Register & Login to get token
    requests.post(f"{base_url}/auth/register", json={"email": unique_email, "password": password, "name": "Rental Owner"})
    login_resp = requests.post(f"{base_url}/auth/login", json={"email": unique_email, "password": password})
    
    # If the system isn't running or endpoint fails, we gracefully skip or assert
    assert login_resp.status_code == 200, f"Failed to login: {login_resp.text}"
    token = login_resp.json().get("access_token") or login_resp.json().get("token")
    headers = {"Authorization": f"Bearer {token}"}
    
    # 2. Create a rental listing
    rental_payload = {
        "title": "Yamaha R15",
        "description": "Sport bike for weekend rides",
        "price_per_day": 50,
        "location": {"lat": 40.7128, "lng": -74.0060}
    }
    create_resp = requests.post(f"{base_url}/rent/bikes", json=rental_payload, headers=headers)
    assert create_resp.status_code in [200, 201], f"Failed to create rental: {create_resp.text}"
    
    # 3. Fetch nearby rentals
    nearby_resp = requests.get(f"{base_url}/rent/bikes/nearby?lat=40.7128&lon=-74.0060&radius=5000", headers=headers)
    assert nearby_resp.status_code == 200, "Failed to fetch nearby rentals"
    data = nearby_resp.json()
    assert isinstance(data, list)

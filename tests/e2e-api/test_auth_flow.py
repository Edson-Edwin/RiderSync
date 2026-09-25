import requests
import uuid

def test_user_registration_and_login(base_url):
    # Use a unique email for each test run to avoid conflicts
    unique_email = f"test_{uuid.uuid4().hex[:8]}@ridersync.com"
    password = "securepassword123"
    
    # 1. Register a new user
    register_payload = {"email": unique_email, "password": password, "name": "Test User"}
    resp = requests.post(f"{base_url}/auth/register", json=register_payload)
    # Depending on implementation, might return 200 or 201
    assert resp.status_code in [200, 201], f"Registration failed: {resp.text}"

    # 2. Login with the new user
    login_payload = {"email": unique_email, "password": password}
    resp = requests.post(f"{base_url}/auth/login", json=login_payload)
    assert resp.status_code == 200, f"Login failed: {resp.text}"
    
    data = resp.json()
    assert "token" in data or "access_token" in data, "Token not found in login response"
    
    token = data.get("token") or data.get("access_token")
    
    # 3. Verify token on a protected route (e.g., getting user profile if it exists)
    # If a specific profile endpoint exists, we check it. 
    # For now, we just ensure login returned a valid structure.
    assert len(token) > 20

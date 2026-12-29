"""Manual smoke check against a disposable gateway."""
import os
import requests


def main():
    gateway = os.environ["API_GATEWAY_URL"].rstrip("/")
    auth_resp = requests.post(f"{gateway}/auth/login", json={
        'email': os.environ["SMOKE_EMAIL"],
        'password': os.environ["SMOKE_PASSWORD"]
    }, timeout=10)
    auth_resp.raise_for_status()
    token = auth_resp.json().get('access_token')

    ride_resp = requests.post(f"{gateway}/rides", json={
        'title': 'Test Ride',
        'description': 'Testing',
        'ride_type': 'PRIVATE',
        'vehicle_profile': 'motorcycle',
        'waypoints': []
    }, headers={'Authorization': f'Bearer {token}'}, timeout=10)
    print("Ride Status:", ride_resp.status_code)
    ride_resp.raise_for_status()


if __name__ == "__main__":
    main()

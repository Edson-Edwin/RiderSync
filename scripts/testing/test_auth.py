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
    print("Login succeeded")


if __name__ == "__main__":
    main()

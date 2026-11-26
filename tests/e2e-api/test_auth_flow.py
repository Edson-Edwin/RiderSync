from pathlib import Path

import requests


def test_user_registration_and_login(base_url, rider):
    _, credentials = rider
    login = requests.post(f"{base_url}/auth/login", json=credentials, timeout=15)
    login.raise_for_status()
    profile = requests.get(f"{base_url}/users/me", headers={"Authorization": "Bearer " + login.json()["access_token"]}, timeout=10)
    profile.raise_for_status()
    assert profile.json()["email"] == credentials["email"]


def test_logout_applies_to_each_protected_service(base_url, rider):
    session, _ = rider
    paths = ("/users/me", "/rides/stats/me", "/rent/bookings/me", "/users/me/tickets")
    for path in paths:
        session.get(base_url + path, timeout=15).raise_for_status()
    image = Path(__file__).resolve().parents[2] / "services/media-service/testdata/orientation-private.png"
    def upload():
        with image.open("rb") as data:
            return session.post(base_url + "/media/upload", files={"file": ("fixture.png", data, "image/png")}, timeout=10)
    upload().raise_for_status()
    session.post(base_url + "/auth/logout", timeout=10).raise_for_status()
    assert upload().status_code == 401
    for path in paths:
        assert session.get(base_url + path, timeout=15).status_code == 401, path

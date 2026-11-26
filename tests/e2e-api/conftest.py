"""Disposable Compose fixture; reads synthetic mail from the test provider."""
import os
import re
import time
import uuid

import pytest
import requests


@pytest.fixture(scope="session")
def base_url():
    return os.getenv("API_GATEWAY_URL", "http://127.0.0.1:8001/api/v1").rstrip("/")


@pytest.fixture
def rider(base_url):
    email = f"api-{uuid.uuid4().hex}@example.invalid"
    credentials = {"email": email, "password": "FixtureOnly123!"}
    response = requests.post(f"{base_url}/auth/register", json={**credentials, "full_name": "Test Rider"}, timeout=15)
    response.raise_for_status()
    mailbox = os.getenv("TEST_MAILBOX_URL", "http://127.0.0.1:18086")
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        delivery = requests.get(mailbox, timeout=5)
        delivery.raise_for_status()
        mail = next((m for m in delivery.json() if m["to"][0]["email"] == email and "verification" in m["subject"].lower()), None)
        if mail:
            break
        time.sleep(.5)
    else:
        pytest.fail("The disposable mailbox did not receive the verification email")
    otp = re.search(r"\b\d{6}\b", mail["textContent"])
    assert otp
    verified = requests.post(f"{base_url}/auth/verify-otp", json={"email": email, "otp": otp.group()}, timeout=15)
    verified.raise_for_status()
    session = requests.Session()
    session.headers["Authorization"] = "Bearer " + verified.json()["access_token"]
    with session:
        yield session, credentials

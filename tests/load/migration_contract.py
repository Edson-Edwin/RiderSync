"""Disposable account, booking and publication receipts across runtime changes."""
from datetime import datetime, timedelta, timezone
from http.client import HTTPConnection
import base64
import json
from urllib.parse import urlsplit
import re
import secrets
import uuid


class Contracts:
    def __init__(self, stack, port):
        self.port = port
        self.stack = stack
        self.password = secrets.token_hex(12) + "Z9!"
        self.users = [str(uuid.uuid4()) for _ in range(5)]
        stack.sql("auth_db", "CREATE EXTENSION IF NOT EXISTS pgcrypto;" + "".join(f"""
            INSERT INTO auth_schema.users(id,email,hashed_password,full_name,is_verified)
            VALUES ('{u}','{u}@example.com',crypt('{self.password}',gen_salt('bf',10)),'Fixture user',true);
            """ for u in self.users))
        stack.sql("auth_db", f"UPDATE auth_schema.users SET role='ROLE_ADMIN' WHERE id='{self.users[-1]}'")
        self.owner, self.rider, self.revoked, self.other, self.admin = [self.login(u) for u in self.users]
        self.api("auth/logout", self.revoked, method="POST")
        self.api("rent/owner/onboard", self.owner, {"businessName": "Fixture Rentals"})
        agency = self.api("rent/agencies", self.owner, {"name": "Test Agency", "latitude": 9, "longitude": 76})
        bike = self.api("rent/bikes", self.owner, dict(motorcycleId=str(uuid.uuid4()), agencyId=agency["id"],
                        hasRentalPermission=True, latitude=9, longitude=76, dailyPrice=1000,
                        make="Test", model="Bike", year=2025))
        self.listing = bike["id"]
        self.receipts = []
        self.api("admin/users/" + self.users[3], self.admin, method="DELETE", status=(503,))
        assert self.api("users/me", self.other)["id"] == self.users[3]
        self.check_clients()

    def check_clients(self):
        result = self.api("ai/safety-score", self.rider, dict(average_speed_kmh=65, max_speed_kmh=85,
                          hard_braking_count=0, rapid_acceleration_count=1, night_riding=False, region="IN"))
        assert result["risk_level"] == "LOW" and result["region"] == "IN"
        event = dict(title="Community Meetup", description="An integration test meetup", event_type="MEETUP",
                     start_at=(datetime.now(timezone.utc)+timedelta(days=3)).isoformat(), capacity=5,
                     location_name="Test location", latitude=9, longitude=76)
        key = str(uuid.uuid4())
        published = self.api("events", self.owner, event, key)
        assert self.api("events", self.owner, event, key)["id"] == published["id"]
        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
        body = (b'--testboundary\r\nContent-Disposition: form-data; name="file"; filename="test.png"\r\n'
                b'Content-Type: image/png\r\n\r\n' + png + b'\r\n--testboundary--\r\n')
        conn = HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("POST", "/api/v1/media/upload", body, {
                "Content-Type": "multipart/form-data; boundary=testboundary",
                "Authorization": "Bearer " + self.owner["access_token"]})
            response = conn.getresponse()
            assert response.status == 201, response.status
            path = urlsplit(json.load(response)["url"]).path
            assert path.startswith("/api/v1/media/files/")
            conn.request("GET", path)
            assert conn.getresponse().read() == png
        finally:
            conn.close()

    def login(self, user):
        return self.api("auth/login", body=dict(email=user + "@example.com", password=self.password))

    def api(self, route, session=None, body=None, key=None, status=(200, 201, 204), method=None):
        headers = {"Content-Type": "application/json"}
        if session:
            headers["Authorization"] = "Bearer " + session["access_token"]
        if key:
            headers["Idempotency-Key"] = key
        conn = HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            conn.request(method or ("POST" if body else "GET"), "/api/v1/" + route,
                         json.dumps(body) if body else None, headers)
            response = conn.getresponse()
            payload = response.read()
            if response.status not in status:
                raise UnexpectedStatus(response.status, status)
            return json.loads(payload) if payload and response.status < 400 else None
        finally:
            conn.close()

    def write(self):
        start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=len(self.receipts)+2)
        booking = dict(listingId=self.listing, startTime=start.isoformat(),
                       endTime=(start+timedelta(days=1)).isoformat(), pricingUnit="DAILY")
        publication = dict(title="Test ride " + uuid.uuid4().hex, privacy="PRIVATE",
                           waypoints=[dict(sequence_order=i, latitude=9+i*0.01, longitude=76+i*0.01)
                                      for i in range(2)])
        for route, session, body in [("rent/bookings", self.rider, booking), ("rides", self.owner, publication)]:
            key = str(uuid.uuid4())
            response = self.api(route, session, body, key)
            self.receipts.append((route, body, key, response["id"]))
        self.api("rent/bookings", self.other, booking, str(uuid.uuid4()), status=(409,))
        self.api("rent/bookings", self.rider, dict(booking, endTime=(start+timedelta(days=2)).isoformat()),
                 self.receipts[-2][2], status=(409,))

    def verify(self):
        assert self.api("users/me", self.owner)["id"] == self.users[0]
        self.api("rides/stats/me", self.revoked, status=(401,))
        self.api("rides/stats/me", self.owner)
        for route, body, key, original in self.receipts:
            if route == "rent/bookings":
                receipt = self.api(route, self.rider, body, key)
                assert receipt["totalAmount"] == 1000 and receipt["renterUserId"] == self.users[1]
                assert self.api(route + "/" + original, self.owner)["id"] == original
            else:
                receipt = self.api(route, self.owner, body, key)
                assert receipt["privacy"] == "PRIVATE" and len(receipt["waypoints"]) == 2
                assert receipt["vehicle_profile"] == "motorcycle"
                self.api(route, self.owner, dict(body, title="Changed"), key, status=(409,))
            assert receipt["id"] == original
        assert int(self.stack.sql("rental_db", f"""
            SELECT count(*) FROM rental_schema.bookings WHERE listing_id='{uuid.UUID(self.listing)}'
            AND total_amount=1000 AND payment_status='UNPAID'""")) == len(self.receipts)//2
        assert int(self.stack.sql("ride_db", f"""
            SELECT count(*) FROM rides_schema.rides WHERE creator_id='{self.users[0]}'""")) == len(self.receipts)//2

    def refresh(self):
        self.rider = self.api("auth/refresh", body={"refresh_token": self.rider["refresh_token"]})
        assert self.api("users/me", self.rider)["id"] == self.users[1]

    def schemas(self):
        """Compare response shapes on the same records without retaining response values."""
        def shape(value):
            if isinstance(value, dict):
                return {re.sub(r"^[0-9a-f-]{36}$", "{id}", k): shape(v) for k, v in value.items()}
            if isinstance(value, list):
                return [shape(value[0])] if value else []
            if type(value) in (int, float):
                return "number"
            return type(value).__name__

        routes = {
            "users/me": self.owner, "users/me/sessions": self.owner,
            "users/me/security-events": self.owner, "users/me/mfa": self.owner,
            "users/me/support-cases": self.owner, "users/me/emergency-contacts": self.owner,
            "users/me/motorcycles": self.owner, "admin/users": self.admin,
            "admin/operations/cases": self.admin, "admin/operations/audit": self.admin,
            "admin/operations/notification-failures": self.admin,
            "rides/stats/me": self.owner, "rides/invitations/me": self.owner,
            "rides/admin/analytics/growth": self.admin, "rides/{ride}": self.owner,
            "rent/agencies/me": self.owner, "rent/agencies/nearby?lat=9&lon=76": self.other,
            "rent/bikes/{bike}": self.rider, "rent/bikes/{bike}/photos": self.other,
            "rent/bikes/nearby?lat=9&lon=76": self.other,
            "rent/my/listings": self.owner, "rent/bikes/my/listings": self.owner,
            "rent/bookings/me": self.rider, "rent/bookings/{booking}": self.rider,
            "rent/admin/agencies": self.admin, "rent/admin/agencies/audit": self.admin,
        }
        for suffix in ("participants", "membership", "tracking-members", "member-view", "roll-call",
                       "rejoin", "leadership", "statuses", "map", "participant-names"):
            routes["rides/{ride}/" + suffix] = self.owner
        for suffix in ("status", "dashboard", "bookings", "calendar", "analytics"):
            routes["rent/owner/" + suffix] = self.owner
        result = {}
        for path, session in routes.items():
            resolved = path.format(ride=self.receipts[1][-1], bike=self.listing, booking=self.receipts[0][-1])
            try:
                result[path] = shape(self.api(resolved, session))
            except UnexpectedStatus as error:
                result[path] = f"HTTP {error.code}"
        return result


class UnexpectedStatus(RuntimeError):
    def __init__(self, code, expected):
        self.code = code
        super().__init__(f"HTTP {code}, expected {expected}")


def schema_differences(before, after, parent=""):
    """Only report field names and type changes. Fixtures never log account data."""
    if isinstance(before, dict) and isinstance(after, dict):
        for name in sorted(before.keys() | after.keys()):
            path = parent+"."+name if parent else name
            if name not in before or name not in after:
                yield path + (" added" if name in after else " missing")
            else:
                yield from schema_differences(before[name], after[name], path)
    elif isinstance(before, list) and isinstance(after, list) and before and after:
        yield from schema_differences(before[0], after[0], parent+"[]")
    elif before != after:
        yield parent + " type changed"

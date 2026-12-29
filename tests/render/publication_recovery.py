"""Drop confirmed HTTP writes, retry through the real endpoint and check PostgreSQL."""
from concurrent.futures import Future
from decimal import Decimal
from http.client import HTTPConnection, RemoteDisconnected
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from threading import Thread
from urllib.request import Request, urlopen
from uuid import UUID, uuid4


def _post_after_lost_response(base, path, token, payload, check, key=None):
    body = json.dumps(payload).encode()
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    if key is not None:
        headers["Idempotency-Key"] = key
    url = base.rstrip("/") + path
    committed = Future()

    class DropSuccess(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            try:
                assert self.path == path
                data = self.rfile.read(int(self.headers["Content-Length"]))
                forwarded = {name: self.headers[name] for name in headers}
                with urlopen(Request(url, data, forwarded), timeout=90) as response:
                    assert response.status in (200, 201)
                    committed.set_result(json.load(response))
            except Exception as error:
                committed.set_exception(error)
            # Close without sending any HTTP status, headers or response body to the client.
            self.close_connection = True

    with HTTPServer(("127.0.0.1", 0), DropSuccess) as proxy:
        worker = Thread(target=proxy.handle_request, daemon=True)
        worker.start()
        client = HTTPConnection(*proxy.server_address, timeout=100)
        try:
            client.request("POST", path, body, headers)
            client.getresponse()
            raise AssertionError("Expected client disconnection before the HTTP response")
        except RemoteDisconnected:
            pass
        finally:
            client.close()
            worker.join(timeout=100)
    before = check(committed.result(timeout=1))
    with urlopen(Request(url, body, headers), timeout=90) as response:
        assert response.status in (200, 201)
        recovered = json.load(response)
    assert check(recovered) == before, f"Retry changed the stored result at {path}"
    return recovered


def publish_after_lost_response(base, token, payload, query):
    key = str(uuid4())
    title = "publication-recovery-" + key

    def check(response):
        ride = UUID(response["id"])
        counts = query(f"""SELECT
          (SELECT count(*) FROM rides_schema.rides WHERE title='{title}'),
          (SELECT count(*) FROM rides_schema.ride_publication_receipts WHERE ride_id='{ride}')""")
        assert counts == "1|1", "Expected one committed ride and publication receipt"
        return ride

    return _post_after_lost_response(base, "/api/v1/rides", token, {**payload, "title": title}, check, key)


def book_after_lost_response(base, token, rider, payload, expected_total, query):
    key = str(uuid4())
    rider, listing = UUID(rider), UUID(payload["listingId"])

    def check(response):
        booking = UUID(response["id"])
        assert UUID(response["listingId"]) == listing and UUID(response["renterUserId"]) == rider
        count, keyed, stored_id, amount, payment = query(f"""
            SELECT count(*), count(*) FILTER (WHERE idempotency_key='{key}'), min(id::text),
                   sum(total_amount), min(payment_status)
            FROM rental_schema.bookings WHERE listing_id='{listing}' AND renter_user_id='{rider}'
            """).split("|")
        assert (count, keyed, stored_id, payment) == ("1", "1", str(booking), "UNPAID")
        assert Decimal(amount) == Decimal(str(response["totalAmount"])) == expected_total
        return booking

    return _post_after_lost_response(base, "/api/v1/rent/bookings", token, payload, check, key)


def rsvp_after_lost_response(base, token, rider, event, capacity, query):
    rider, event = UUID(rider), UUID(event)

    def check(response):
        assert UUID(response["event_id"]) == event and UUID(response["user_id"]) == rider
        assert response["status"] == "GOING"
        seats = query(f"""SELECT e.capacity, e.attendee_count, count(a.user_id),
                    count(*) FILTER (WHERE a.user_id='{rider}' AND a.status='GOING')
                  FROM events_schema.events e LEFT JOIN events_schema.event_attendees a ON a.event_id=e.id
                  WHERE e.id='{event}' GROUP BY e.capacity, e.attendee_count""")
        assert seats == f"{capacity}|1|1|1", "Expected one admission consuming exactly one place"
        return response["status"]

    return _post_after_lost_response(base, f"/api/v1/events/{event}/rsvp", token, {}, check)


def chat_after_lost_response(base, token, actor, payload, query):
    key = str(uuid4())
    actor, ride = UUID(actor), UUID(payload["ride_id"])

    def check(response):
        count, stored_id, sequence = query(f"""
            SELECT count(*), min(id), min(sequence) FROM chat_schema.messages
            WHERE ride_id='{ride}' AND sender_id='{actor}' AND idempotency_key='{key}'
            """).split("|")
        assert count == "1" and response["id"] == stored_id and str(response["sequence"]) == sequence
        return stored_id, sequence

    saved = _post_after_lost_response(base, "/api/v1/chat/messages", token, payload, check, key)
    return saved, key

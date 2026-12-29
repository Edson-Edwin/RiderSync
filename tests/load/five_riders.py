"""Authenticated loopback fixture for AuthorityStack. No remote targets or real accounts."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from datetime import datetime, timezone
import http.client
import json
import math
from time import monotonic, sleep
import uuid

from realtime_failover import test_token


def frames(line):
    if not line.startswith(b"data: ") or line.strip() == b"data: {}":
        return []
    value = json.loads(line[6:])
    return value if isinstance(value[0], list) else [value]


def receive(response, viewer, users, rounds, sent, deadline):
    expected = {user: 0 for user in users if user != viewer}
    times = []
    while len(times) < rounds * len(expected):
        line = response.readline(65536)
        # Heartbeats keep a socket timeout alive even if a final fix was lost.
        if monotonic() >= deadline:
            raise RuntimeError("timed out waiting for all peer fixes")
        if not line:
            raise RuntimeError("tracking stream ended early")
        for sender, stamp, lat, lon, speed, heading, accuracy in frames(line):
            if sender == viewer:
                continue
            seq = expected[sender]
            at = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
            sent_at, due = sent[sender][seq]
            if (at != sent_at or lat != 10 + seq * .0001 or lon != 76 or
                    speed != 35 or heading != 90 or accuracy != 7):
                raise RuntimeError("unexpected, skipped or reordered fix")
            times.append((monotonic() - due) * 1000)
            expected[sender] += 1
    return times


def exercise(stack, bench, port, rounds, recreate, check_map=False, *, fixture=99):
    def sql(database, statement):
        return stack.docker(*stack.compose, "exec", "-T", "postgres", "psql", "-XAtq",
                            "-v", "ON_ERROR_STOP=1", "-U", "roadsync", "-d", database, stdin=statement)

    row = sql("ride_db", f"SELECT id, creator_id FROM rides_schema.rides WHERE title='Fixture {int(fixture)}'")
    ride, owner = map(str, map(uuid.UUID, row.split("|")))
    users = [owner] + [str(uuid.uuid4()) for _ in range(4)]
    sql("auth_db", "".join(f"""INSERT INTO auth_schema.users(id,email,hashed_password,full_name,is_verified)
        VALUES ('{u}','{u}@example.invalid','fixture','Fixture rider',true);""" for u in users))
    sql("ride_db", f"UPDATE rides_schema.rides SET status='ACTIVE',privacy='PRIVATE' WHERE id='{ride}';"
        + "".join(f"""INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status)
                  VALUES ('{ride}','{u}','RIDER','ACCEPTED');""" for u in users[1:]))
    headers = {u: {"Authorization": "Bearer " + test_token(stack.env["JWT_SECRET"], u),
                   "Content-Type": "application/json"} for u in users}

    def api(user, route, body=None, status=200, key=None, method=None):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
        try:
            h = dict(headers[user])
            if key:
                h["Idempotency-Key"] = key
            conn.request(method or ("POST" if body else "GET"), "/api/v1/" + route,
                         json.dumps(body) if body else None, h)
            response = conn.getresponse()
            if response.status != status:
                raise RuntimeError(f"{route.split('?')[0]} HTTP {response.status}, expected {status}")
            payload = response.read()
            return json.loads(payload) if payload and status < 400 else None
        finally:
            conn.close()

    names = set(stack.docker(*stack.compose, "--profile", "full", "ps", "--services").splitlines())
    groups, images = stack.state(names)
    sent = {u: [] for u in users}
    sessions = {u: uuid.uuid4().hex for u in users}

    def upload(user, seq, due):
        now = datetime.now(timezone.utc)
        sent[user].append((now, due))
        ack = api(user, "ws/broadcast", dict(ride_id=ride, sharing_session=sessions[user],
                  start_sharing=seq == 0, timestamp=now.isoformat(), latitude=10 + seq * .0001,
                  longitude=76, speed_kmh=35, heading=90, accuracy=7))
        if not ack["distributed"] or not ack["gps_persisted"]:
            raise RuntimeError("fix not committed")
        return (monotonic() - due) * 1000

    with ThreadPoolExecutor(max_workers=12) as pool, ExitStack() as streams:
        connections = {}
        for user in users:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
            streams.callback(conn.close)
            conn.request("GET", f"/ws/tracking?ride_id={ride}&pulse=1&compact=1&batch=2", headers=headers[user])
            response = streams.enter_context(conn.getresponse())
            if response.status != 200:
                raise RuntimeError(f"tracking HTTP {response.status}")
            connections[user] = response
        deadline = monotonic() + rounds + 5
        readers = [pool.submit(receive, stream, user, users, rounds, sent, deadline)
                   for user, stream in connections.items()]
        samples = [bench.sample(groups)]
        start = monotonic()
        late = 0
        writes = []
        for seq in range(rounds):
            due = start + seq
            sleep(max(0, due - monotonic()))
            late += int(monotonic() - due > .05)
            writes.extend(pool.submit(upload, u, seq, due) for u in users)
            if seq % 5 == 0:
                for t in [pool.submit(api, u, f"rides/{ride}/participants") for u in users]:
                    if len(t.result()) != 5:
                        raise RuntimeError("incomplete roster")
            sleep(max(0, due + 1 - monotonic()))
            samples.append(bench.sample(groups))
        uploads = sorted(task.result() for task in writes)
        viewers = [sorted(task.result()) for task in readers]
        times = sorted(v for viewer in viewers for v in viewer)
    if stack.state(names) != (groups, images):
        raise RuntimeError("container identity changed during ride")
    if late or max(times[-1], uploads[-1]) >= 1000:
        raise RuntimeError("fixture missed a deadline or fixes crossed the sample window")
    result = bench.summarize(samples, [])
    result.update(uploads=len(uploads), deliveries=len(times), late_rounds=late,
                  upload_p95_ms=round(uploads[math.ceil(.95 * len(uploads))-1], 3),
                  peer_p95_ms=round(times[math.ceil(.95 * len(times))-1], 3),
                  peer_p99_ms=round(times[math.ceil(.99 * len(times))-1], 3),
                  worst_viewer_p95_ms=round(max(v[math.ceil(.95 * len(v))-1] for v in viewers), 3),
                  peer_max_ms=round(times[-1], 3),
                  over_500_ms=sum(t > 500 for t in times))
    if recreate:
        verify_chat(stack, api, ride, users, names)
        result["chat_recreated"] = True
    if check_map:
        verify_map(api, ride, users, sql)
        result["map_revalidated"] = True
        if recreate:
            api(users[1], "chat/messages?ride_id=" + ride, status=403)
            result["chat_denied_after_removal"] = True
    # The broker probe verifies the same public page again after replacement.
    sql("ride_db", f"""DELETE FROM rides_schema.ride_participants WHERE ride_id='{ride}' AND user_id<>'{owner}';
                      UPDATE rides_schema.rides SET status='PUBLISHED', privacy='PUBLIC' WHERE id='{ride}';""")
    return result


def verify_map(api, ride, users, sql):
    owner, viewer = users[:2]
    def read(user, revision):
        return api(user, "rides/graphql", {"operationName": "RideMap", "variables": {"rideId": ride},
                                          "extensions": {"mapRevision": revision}})

    initial = read(viewer, "")
    revision = initial.get("extensions", {}).get("mapRevision")
    if not revision or initial.get("errors") or len(initial["data"]["participants"]) != 5:
        raise RuntimeError("missing conditional map or incomplete roster")
    repeat = read(viewer, revision)
    if repeat.get("data") is not None or not repeat["extensions"].get("unchanged") or repeat.get("errors"):
        raise RuntimeError("unchanged map returned an unexpected payload")
    if not read(owner, revision).get("data"):
        raise RuntimeError("revision was reused across viewers")
    # A profile edit does not touch the ride timestamp.
    sql("auth_db", f"UPDATE auth_schema.users SET full_name='Revised fixture' WHERE id='{owner}'")
    changed = read(viewer, revision)
    if not any(r["full_name"] == "Revised fixture" for r in changed["data"]["participants"]):
        raise RuntimeError("profile edit was hidden by a stale map revision")
    api(owner, f"rides/{ride}/participants/{viewer}", status=204, method="DELETE")
    denied = read(viewer, changed["extensions"]["mapRevision"])
    if not denied.get("errors") or denied.get("extensions", {}).get("unchanged") or any(
            (denied.get("data") or {}).values()):
        raise RuntimeError("map reused after revocation")


def verify_chat(stack, api, ride, users, names):
    owner, reader, cleared = users[:3]
    def send():
        return api(owner, "chat/messages", dict(ride_id=ride, content="fixture"), 201, "retry-1")["id"]
    msg = send()
    api(reader, "chat/receipts", dict(ride_id=ride, message_ids=[msg], state="read"))
    api(cleared, "chat/clear", dict(ride_id=ride))
    stack.recreate("chat-service")
    stack.ready(names)
    def history(user):
        return api(user, "chat/messages?ride_id=" + ride)["messages"] or []
    rows = history(reader)
    if (len(rows) != 1 or rows[0]["id"] != msg or not rows[0]["read_by_me"]
            or history(cleared) or send() != msg or len(history(owner)) != 1):
        raise RuntimeError("chat history, read state, clear boundary or deduplication lost")

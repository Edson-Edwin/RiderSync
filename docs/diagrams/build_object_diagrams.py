"""Illustrative object snapshots using the current RiderSync model fields.

No production data is read. Short ID labels stand for UUIDs where applicable.
Only selected object links are drawn; remaining references are explicit slots.
"""
from pathlib import Path
from object_sample_overview import overview

OUT = Path(__file__).resolve().parent
STYLE = """top to bottom direction
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 14
skinparam objectFontSize 15
skinparam ArrowFontSize 11
skinparam objectBackgroundColor white
skinparam objectBorderColor #333333
skinparam objectFontColor #111111
skinparam ArrowColor #333333
skinparam linetype ortho
skinparam nodesep 80
skinparam ranksep 40
hide empty methods
"""


def obj(alias, typ, slots, kind=""):
    stereo = f" <<{kind}>>" if kind else ""
    return (f'object "<u>{alias} : {typ}</u>" as {alias}{stereo} {{\n'
            + "\n".join(f"  {s}" for s in slots) + "\n}\n")


def chart(name, title, objects, links, sources, note=""):
    return (f"@startuml {name}\n' Source checked: 20 October 2026.\n"
            f"' Source: {sources}\n' A4 portrait export; 10 mm margins.\n"
            f"title {title}\n{STYLE}" + "".join(objects) + "\n".join(links)
            + "\nlegend bottom\n  Illustrative snapshot: 20 Oct 2026, 09:10 IST. Selected slots and links.\n"
            + "  Short IDs represent UUIDs where required. Values are fictional.\n"
            + "  Underlined headers identify instances; lines are object links.\n"
            + ("  " + note.replace("\n", "\n  ") + "\n" if note else "")
            + "endlegend\n@enduml\n")


def user(alias="rider", uid="U2", name="Diya Rao", role="ROLE_USER"):
    return obj(alias, "User", [f"id = {uid}", f'fullName = "{name}"', f'role = "{role}"',
                               "isActive = true", "isVerified = true"])


def ride():
    return obj("ride", "Ride", ['id = R1', 'creatorId = U1', 'title = "Morning Group Ride"',
                                'status = "ACTIVE"', 'privacy = "PUBLIC"'])


def participant(alias="member", uid="U2", role="RIDER"):
    return obj(alias, "RideParticipant", [f"rideId = R1", f"userId = {uid}",
                                          f'role = "{role}"', 'status = "ACCEPTED"'])


def main():
    # Compact main view follows the user's record-box reference.
    (OUT / "ridersync-object-latest.puml").write_text(overview())
    details = []

    details.append(chart("ridersync-object-detail-01", "RiderSync - Account and Garage Objects", [
        obj("session", "RefreshToken", ["id = S1", "userId = U2", 'userAgent = "RiderSync browser"',
            'lastUsedAt = "2026-10-20T09:08+05:30"', 'expiresAt = "2026-10-27T09:08+05:30"']), user(),
        obj("bike", "Motorcycle", ["id = B1", "userId = U2", 'make = "Royal Enfield"',
            'model = "Classic 350"', "year = 2025", "isPrimary = true"]),
        obj("contact", "EmergencyContact", ["id = C1", "userId = U2", 'name = "Mira Rao"',
            'relationship = "Sibling"', 'phoneNumber = "+91-EXAMPLE"'])],
        ["session -down- rider : userId", "rider -down- bike : userId", "rider -down- contact : userId",
         "bike -[hidden]right- contact"],
        "services/auth-service/src/main/java/com/ridersync/auth/domain/{User,Motorcycle,EmergencyContact,RefreshToken}.java",
        "Secrets and tokens are omitted. Contact data supports manual emergency actions."))

    details.append(chart("ridersync-object-detail-02", "RiderSync - Ride and Route Objects", [
        user("leader", "U1", "Aarav Shah"), ride(),
        obj("stop", "Waypoint", ["id = W1", "ride = ride", "sequenceOrder = 1", 'locationName = "Fuel stop"',
            "latitude = 13.0100", "longitude = 77.6000", "isStopover = true"]),
        participant("leaderMember", "U1", "LEADER"), participant(), user()],
        ["leader -down- ride : creatorId", "ride -down- stop : ride",
         "ride -down- leaderMember : rideId", "ride -down- member : rideId", "member -down- rider : userId",
         "stop -[hidden]down- leaderMember", "leaderMember -[hidden]right- member"],
        "services/ride-service/src/main/java/com/ridersync/rides/domain/{Ride,Waypoint,RideParticipant}.java; RideService.java",
        "Both leader and rider have ACCEPTED membership. Only one waypoint is shown.\n"
        "Ride is ACTIVE after leader start; route and membership links use existing fields."))

    details.append(chart("ridersync-object-detail-03", "RiderSync - Ride Group Chat Objects", [
        obj("room", "ChatRoom", ["RideID = R1", "CreatorID = U1", 'Status = "ACTIVE"']),
        obj("message", "ChatMessage", ["ID = M1", "RideID = R1", "SenderID = U1",
            'Content = "Meet at fuel stop"', "Pinned = true", "Sequence = 101", "RecipientCount = 1",
            "DeliveredCount = 1", "ReadCount = 1"]),
        obj("metadata", "MessageMetadata", ['ReplyTo = ""', "Mentions = [U2]", "Meeting = meeting"]),
        obj("meeting", "MeetingPoint", ['Name = "Fuel stop"', "Latitude = 13.0100", "Longitude = 77.6000"]),
        obj("receipt", "message_recipients", ["message_id = M1", "user_id = U2",
            'delivered_at = "09:09:10 IST"', 'read_at = "09:09:12 IST"'], "row"),
        obj("reaction", "reactions", ["message_id = M1", "user_id = U2", 'emoji = "♥"'], "row"),
        obj("historyView", "cleared_chats", ["ride_id = R1", "user_id = U2", "through_sequence = 90"], "row")],
        ["room -down- message : RideID", "message -down- metadata : Metadata", "metadata -down- meeting : Meeting",
         "message -down- receipt : receipt", "message -right- reaction : message_id",
         "room -right- historyView : ride_id", "metadata -[hidden]right- receipt",
         "reaction -[hidden]down- receipt"],
        "services/chat-service/main.go; chat_features.go; postgres.go",
        "SQL rows use their real table names; they are not invented application classes.\n"
        "M1 remains visible after the user's clear-through sequence 90.\n"
        "ReplyTo is empty in this snapshot; replies are supported but not selected here."))

    details.append(chart("ridersync-object-detail-04", "RiderSync - GPS and Realtime Objects", [
        ride(), participant(), user(),
        obj("position", "GPSLocation", ["UserID = U2", "RideID = R1", "Latitude = 12.9716", "Longitude = 77.5946",
            "SpeedKmh = 32.0", "Heading = 45.0", 'Timestamp = "2026-10-20T09:10+05:30"']),
        obj("broadcast", "LocationBroadcast", ["UserID = U2", "RideID = R1", "Latitude = 12.9716", "Longitude = 77.5946",
            "SpeedKmh = 32.0", "Accuracy = 8.0", 'Timestamp = "2026-10-20T09:10+05:30"']),
        obj("snapshot", "RideLocationSnapshot", ["id = G1", "rideId = R1", "userId = U2", "latitude = 12.9716",
            "longitude = 77.5946", 'observedAt = "2026-10-20T09:10+05:30"'])],
        ["ride -down- member : rideId", "member -down- rider : userId", "rider -down- position : UserID",
         "ride -right- snapshot : rideId", "snapshot -[hidden]down- broadcast", "position -[hidden]right- broadcast"],
        "services/platform/gps.go; websocket-service/models.go; rides/domain/RideLocationSnapshot.java",
        "GPS, broadcast and stored snapshot are separate representations for U2 / R1.\n"
        "Matching coordinates are illustrative; storage paths are not one atomic update."))

    details.append(chart("ridersync-object-detail-05", "RiderSync - Rental Marketplace Objects", [
        obj("owner", "RentalOwner", ["userId = U3", 'businessName = "City Bike Rentals"', 'status = "ACTIVE"']),
        obj("agency", "Agency", ["id = A1", "ownerUserId = U3", 'name = "City Bike Rentals"', 'verificationStatus = "VERIFIED"']),
        obj("listing", "RentalListing", ["id = L1", "ownerUserId = U3", "agency = agency", "motorcycleId = B3",
            'status = "ACTIVE"', "dailyPrice = 1200.00", 'model = "Classic 350"']),
        obj("booking", "Booking", ["id = BK1", "listing = listing", "renterUserId = U2",
            'rentalPeriod = "22 Oct - 24 Oct 2026"', 'status = "PENDING"', 'paymentStatus = "UNPAID"',
            'pricingUnit = "DAILY"', "unitPrice = 1200.00", "totalAmount = 2400.00"]),
        obj("photo", "RentalListingPhoto", ["id = PH1", "listing = listing", 'mediaUrl = "/api/v1/media/files/<image>.jpg"',
            "displayOrder = 0"]), user()],
        ["owner -down- agency : ownerUserId", "agency -down- listing : agency", "listing -down- booking : listing",
         "listing -down- photo : listing", "booking -down- rider : renterUserId", "booking -[hidden]right- photo"],
        "services/rental-service/src/main/java/com/ridersync/rental/domain/{RentalOwner,Agency,RentalListing,Booking,RentalListingPhoto}.java",
        "Future two-day reservation; daily pricing gives 2 x 1200.00 = 2400.00.\n"
        "UNPAID is independent of booking status. Media file name is abbreviated."))

    details.append(chart("ridersync-object-detail-06", "RiderSync - Event Participation Objects", [
        user("organizer", "U1", "Aarav Shah"),
        obj("event", "Event", ["ID = E1", "CreatorID = U1", 'Title = "Weekend Rider Meetup"', 'Status = "PUBLISHED"',
            'StartAt = "2026-10-25T08:00+05:30"', "Capacity = 1", "AttendeeCount = 1", "IsPaid = false", "TicketPrice = 0"]),
        obj("going", "Attendee", ["EventID = E1", "UserID = U2", 'Status = "GOING"']),
        obj("waiting", "Attendee", ["EventID = E1", "UserID = U4", 'Status = "WAITLISTED"']), user(),
        obj("bookmark", "event_bookmarks", ["event_id = E1", "user_id = U2"], "row")],
        ["organizer -down- event : CreatorID", "event -down- going : EventID", "event -down- waiting : EventID",
         "going -down- rider : UserID", "rider -down- bookmark : user_id", "going -[hidden]right- waiting"],
        "services/event-service/internal/domain/{event/event.go,attendee/attendee.go}; postgres/bookmark_repository.go",
        "One place is occupied; U4 is waitlisted. Bookmark also references E1.\n"
        "Ticket retrieval exists, but paid checkout is disabled; no purchase is invented."))

    details.append(chart("ridersync-object-detail-07", "RiderSync - Security and Support Objects", [
        user(), obj("mfa", "account_mfa", ["user_id = U2", "enabled = true"], "row"),
        obj("support", "support_cases", ["id = SC1", "user_id = U2", 'category = "SUPPORT"',
            'subject = "Location sharing help"', 'status = "IN_REVIEW"'], "row"),
        obj("review", "audit_log", ["id = AU1", "actor_id = U5", 'action = "CASE_IN_REVIEW"',
            "target_id = SC1", 'detail = "Investigating GPS permissions"'], "row"),
        user("admin", "U5", "Nila Sen", "ROLE_ADMIN")],
        ["rider -down- support : user_id", "rider -right- mfa : user_id", "support -down- review : target_id",
         "review -down- admin : actor_id"],
        "auth-service/src/main/resources/db/migration/V8__account_security_and_support.sql; AdminOperationsController.java",
        "SQL-backed instances are labelled <<row>>. MFA secrets are omitted.\n"
        "The audit target is a case ID string; actor_id identifies the reviewing admin."))

    details.append(chart("ridersync-object-detail-08", "RiderSync - AI and Notification Objects", [
        obj("routeRequest", "RouteOptimizationRequest", ["waypoints = [point1, point2]", "prefer_scenic = true",
            "avoid_highways = false", 'region = "IN"']),
        obj("point1", "RoutePoint", ["latitude = 12.9716", "longitude = 77.5946", 'location_name = "Start"']),
        obj("point2", "RoutePoint", ["latitude = 13.0100", "longitude = 77.6000", 'location_name = "Fuel stop"']),
        obj("safetyRequest", "SafetyScoreRequest", ["average_speed_kmh = 45.0", "max_speed_kmh = 80.0",
            "hard_braking_count = 1", "rapid_acceleration_count = 1", "night_riding = false", 'region = "IN"']),
        obj("mailEvent", "OutboxEvent", ["id = O1", 'topic = "security.login"', "published = false",
            "errorCount = 0", "payload = serialized loginPayload"]),
        obj("loginPayload", "JSON value", ['email = "diya@example.com"', 'time = "2026-10-20T03:38:00Z"',
            'device = "RiderSync browser"'], "value")],
        ["routeRequest -down- point1 : waypoints[0]", "routeRequest -down- point2 : waypoints[1]",
         "point1 -[hidden]right- point2", "point1 -[hidden]down- safetyRequest",
         "safetyRequest -[hidden]down- mailEvent", "mailEvent -down- loginPayload : serialized payload"],
        "services/ai-service/main.py; auth/domain/OutboxEvent.java; AccountSecurityService.java; notification-service",
        "Route and safety requests are independent API input objects, not stored entities.\n"
        "An unpublished outbox event represents an email awaiting hand-off.\n"
        "Media is represented by RentalListingPhoto.mediaUrl on the rental sheet."))

    (OUT / "ridersync-object-details.puml").write_text("\n".join(details))
    print(f"Generated one object overview and {len(details)} detailed object snapshots")


if __name__ == "__main__":
    main()

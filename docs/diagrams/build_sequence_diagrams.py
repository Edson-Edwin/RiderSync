"""Source-backed RiderSync sequence diagrams; render with PlantUML.

The main page follows the user's four-lifeline reference. Backend services and
data stores are logical aggregates there. Detail pages expand individual flows.
"""
from pathlib import Path

OUT = Path(__file__).resolve().parent
STYLE = """hide footbox
scale max 1400*1950
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 13
skinparam sequenceMessageAlign center
skinparam ParticipantPadding 15
skinparam BoxPadding 5
skinparam sequence {
  ArrowColor #222222
  LifeLineBorderColor #555555
  LifeLineBackgroundColor white
  ParticipantBorderColor #333333
  ParticipantBackgroundColor white
  ParticipantFontColor #111111
  ActorBorderColor #222222
  ActorBackgroundColor white
  ActivationBorderColor #444444
  ActivationBackgroundColor white
  GroupBorderColor #777777
  GroupBackgroundColor white
  DividerBorderColor #888888
  DividerBackgroundColor #F5F5F5
  MessageSpacing 5
}
"""


def begin(name, title, backend="Backend\\nServices", store="Data Stores\\nPostgreSQL / Redis", actor="Rider"):
    return f"""@startuml {name}
' Current RiderSync source: 19 October 2026. A4 portrait; 10 mm print margins.
title {title}
{STYLE}
actor "{actor}" as User
participant "Website / App" as UI
participant "{backend}" as API
participant "{store}" as DB
"""


def query(request, response):
    return f"API -> DB : {request}\nactivate DB\nDB --> API : {response}\ndeactivate DB\n"


def call(action, request, storage_request, storage_response, result, display):
    return (f"User -> UI : {action}\nactivate UI\nUI -> API : {request}\nactivate API\n"
            + query(storage_request, storage_response)
            + f"API --> UI : {result}\ndeactivate API\nUI --> User : {display}\ndeactivate UI\n")


def finish(legend):
    return "legend bottom\n  " + legend.replace("\n", "\n  ") + "\nendlegend\n@enduml\n"


def main():
    main = begin("ridersync-sequence-latest", "RiderSync - Typical Ride Session")
    main += """== Sign in ==
User -> UI : Login
activate UI
UI -> API : Credentials; MFA code if enabled
activate API
"""
    main += query("Load account and MFA settings", "Account / security record")
    main += "API -> API : Check credentials; MFA if enabled\n"
    main += """API --> UI : Access token, refresh token, user
deactivate API
UI --> User : Display home page
deactivate UI

== Join a public ride ==
User -> UI : Select ride and join
activate UI
UI -> API : Join ride with access token
activate API
"""
    main += query("Save accepted participant", "Membership committed")
    main += """API --> UI : Accepted membership
deactivate API
UI --> User : Open ride view
deactivate UI

== Live location sharing ==
User -> UI : Enable location sharing
activate UI
UI -> API : Location update + access token
activate API
"""
    main += query("Store latest shared location", "Write acknowledged")
    main += """API --> UI : Location accepted
deactivate API
UI --> User : Show sharing status
deactivate UI

== Ride group chat ==
User -> UI : Send a group message
activate UI
UI -> API : Ride ID, content and metadata
activate API
"""
    main += query("Save message and recipient receipts", "Message committed")
    main += """API --> UI : 201 Created + saved message
deactivate API
UI --> User : Display sent message
deactivate UI

== Logout ==
User -> UI : Logout
activate UI
UI ->> API : Request session revocation
activate API
UI --> User : Clear local session; show sign-in
deactivate UI
"""
    main += query("Delete refresh sessions; blacklist token", "Revocation recorded")
    main += "API --> UI : Logout request completed\ndeactivate API\n"
    main += finish("Successful sign-in, public-ride join and foreground sharing are shown.\n"
                   "Selected interactions are shown; service/storage boundaries and internal checks are grouped.\n"
                   "Location updates repeat while sharing. Other riders fetch chat after a change notice.\n"
                   "Additional workflows and expanded interactions are in the companion sequence sheets.")
    (OUT/"ridersync-sequence-latest.puml").write_text(main)

    details = []
    s = begin("ridersync-sequence-detail-01", "RiderSync - Account, OTP and Security", "Auth Service", "Auth PostgreSQL\\nRedis / Outbox", "User")
    s += "== Registration ==\n"
    s += call("Register account", "Submit email / password", "Save pending OTP challenge + outbox", "Challenge committed", "Verification required", "Enter emailed OTP")
    s += "note over API, DB : Outbox delivery sends the OTP through configured email delivery.\n"
    s += call("Submit OTP", "Verify email OTP", "Read challenge; persist user + session", "Transaction committed", "Tokens and verified user", "Account ready")
    s += "== Security actions (authenticated user) ==\nopt User chooses an account action\n"
    s += call("Choose MFA / sessions / export", "Authorized account request", "Read/update security records", "Records / confirmation", "Action result", "Update account screen")
    s += "end\nopt Support, moderation, dispute or deletion request\n"
    s += call("Submit request", "Validated support-case request", "Insert support case + audit", "Case reference", "Case status", "Show request tracking")
    s += "end\n"
    s += finish("MFA setup/enable/revoke, exports and support/deletion are separate optional actions.\n"
                "Source: AuthService, AccountSecurityService and AccountControlController.")
    details.append(s)

    s = begin("ridersync-sequence-detail-02", "RiderSync - Ride Planning and Membership", "Ride / Routing\\nServices", "Rides PostgreSQL\\nRoute provider / cache")
    s += "== Plan and create a ride ==\n"
    s += call("Select route and waypoints", "Calculate route / search locations", "Request route from configured provider", "Route geometry / distance / ETA", "Route details", "Preview route and voice directions")
    s += call("Create / schedule ride", "Validated ride + waypoints", "Insert ride, waypoints and leader", "Ride committed", "Created ride", "Show ride details")
    s += "== Join and manage participants ==\n"
    s += "User -> UI : Join public ride\nactivate UI\nUI -> API : Join request with user token\nactivate API\n"
    s += query("Read ride and membership", "Ride / member state")
    s += "API -> API : Check join eligibility\n"
    s += query("Save accepted participant + outbox", "Membership committed")
    s += "API --> UI : Accepted membership\ndeactivate API\nUI --> User : Open ride view\ndeactivate UI\n"
    s += "opt Leader invites / approves / removes, or starts / ends ride\n"
    s += call("Select leader action", "Leader-authorized ride request", "Update participant / ride state", "Change committed", "Updated state", "Refresh ride screen")
    s += "end\n"
    s += finish("Private rides use code/invitation flows; route optimization uses configured routing components.\n"
                "Source: RideService, MapRoutingService, JspritOptimizerService and RideController.")
    details.append(s)

    s = begin("ridersync-sequence-detail-03", "RiderSync - Live GPS and Group Locations", "Realtime / Ride\\nServices", "Shared Redis\\nPostgreSQL snapshots")
    s += "User -> UI : Enable sharing; grant location access\nactivate UI\n"
    s += "loop Fresh foreground GPS fixes / heartbeat\nUI -> API : Authenticated location + timestamp\nactivate API\nAPI -> API : Verify token, coordinates and membership\n"
    s += query("Store ordered shared position", "Durable write acknowledged")
    s += "API --> UI : Location accepted\ndeactivate API\nend\n"
    s += "UI --> User : Show sharing / retry status\ndeactivate UI\n"
    s += "== View group positions ==\n"
    s += call("View ride map", "Request / subscribe to ride positions", "Read latest authorized ride positions", "Position snapshot", "Latest positions", "Update rider markers")
    s += "== Stop sharing ==\n"
    s += "User -> UI : Stop sharing\nactivate UI\nUI -> UI : Release local GPS watch\nUI -> API : Send stop update\nactivate API\n"
    s += query("Store stop tombstone / inactive state", "Stop recorded")
    s += "API --> UI : Stop acknowledged\ndeactivate API\nUI --> User : Sharing stopped\ndeactivate UI\n"
    s += finish("Transport can use websocket/HTTP and Redis/Kafka according to deployment configuration.\n"
                "Snapshots and latest positions are separate data paths; this view groups their backend roles.\n"
                "Source: LiveTrackingContext, TrackingAPI, websocket ingest, platform GPS and ride snapshots.")
    details.append(s)

    s = begin("ridersync-sequence-detail-04", "RiderSync - Group Chat and Receipts", "Chat / Ride\\nServices", "Chat / Rides\\nPostgreSQL")
    s += 'participant "Other Rider App" as Other\n'
    s += "== Send message ==\nUser -> UI : Send message / reply / meeting point\nactivate UI\nUI -> API : Message + ride ID + metadata\nactivate API\n"
    s += query("Read accepted ride membership", "Membership / recipients")
    s += "API -> API : Validate membership and metadata\n"
    s += query("Insert message + recipient receipts", "Message committed")
    s += "API --> UI : 201 Created + saved message\ndeactivate API\nUI --> User : Show sent message\ndeactivate UI\n"
    s += "== A subscribed ride member's client ==\n"
    s += "note over Other : Authorized ride member; existing SSE subscription\n"
    s += "API ->> Other : SSE update notice (no message content)\nactivate Other\nOther -> API : Fetch messages with access token\nactivate API\n"
    s += query("Recheck membership; read message page", "Authorized message history")
    s += "API --> Other : Message page\ndeactivate API\nOther -> Other : Display new messages\ndeactivate Other\n"
    s += "opt Record delivery / read status\n"
    s += "Other -> API : Record delivery / read receipt\nactivate API\n"
    s += query("Update this member's receipt", "Receipt committed")
    s += "API --> Other : Updated receipt totals\ndeactivate API\n"
    s += "end\n"
    s += finish("Replies, mentions, meeting points and reactions are supported; pin/unpin requires a ride leader.\n"
                "Change notices trigger authorized reads. Chat may fall back to polling.\n"
                "Source: chat_handlers.go, chat_features.go, chat_events.go and chat persistence.")
    details.append(s)

    s = begin("ridersync-sequence-detail-05", "RiderSync - Rental Booking", "Rental Service", "Rental PostgreSQL")
    s += "== Discover rental bikes ==\n"
    s += call("Search bikes / agencies", "Search by location and filters", "Query active listings / agency details", "Matching listings", "Rental choices", "Show bikes and prices")
    s += "== Create booking ==\nUser -> UI : Choose bike, period and pricing unit\nactivate UI\nUI -> API : Booking request + idempotency key\nactivate API\n"
    s += query("Load listing / existing idempotent booking", "Listing / booking state")
    s += "API -> API : Validate active listing; calculate total\n"
    s += "API -> DB : Insert booking + outbox in transaction\nactivate DB\nalt Available rental period\n"
    s += "DB --> API : Commit PENDING / UNPAID booking\n"
    s += "API --> UI : Booking reference and quoted amount\nelse Conflicting reservation\nDB --> API : Overlap constraint conflict; rollback\nAPI --> UI : Conflict response\nend\ndeactivate DB\ndeactivate API\nUI --> User : Show booking / conflict result\ndeactivate UI\n"
    s += "opt Cancel an eligible own booking\n"
    s += call("Cancel booking", "Authorized status change", "Update eligible booking state", "Change committed", "Updated booking", "Refresh My Bookings")
    s += "end\n"
    s += finish("Booking creation does not complete a payment. Period overlaps are enforced by database constraints.\n"
                "Source: BookingService, BookingController and rental schema migrations.")
    details.append(s)

    s = begin("ridersync-sequence-detail-06", "RiderSync - Events and Participation", "Event Service", "Events PostgreSQL\\nDiscovery cache")
    s += "== Find events ==\n"
    s += call("Discover nearby events", "Location / date / category filters", "Query matching events / cache", "Event page and discovery data", "Event results", "Show event feed")
    s += "opt Create or edit own event\n"
    s += call("Submit event details", "Creator-authorized event request", "Insert/update validated event", "Event committed", "Event details", "Show event page")
    s += "end\n== RSVP and bookmarks ==\n"
    s += call("RSVP / withdraw / bookmark", "Authorized event action", "Update attendance / bookmark record", "Current participation state", "Updated state", "Refresh event and capacity display")
    s += "opt View existing tickets\n"
    s += call("Open My Tickets", "Get current user's tickets", "Read tickets by user ID", "Ticket list", "Existing tickets", "Show ticket list")
    s += "end\n"
    s += finish("Paid event checkout is disabled in the current implementation.\n"
                "Source: event handlers, discovery service, attendee repository, bookmark repository and ticket service.")
    details.append(s)

    s = begin("ridersync-sequence-detail-07", "RiderSync - Owner and Admin Operations", "Rental / Auth\\nServices", "PostgreSQL\\nAudit / Outbox", "Owner / Admin")
    s += "opt Rental-owner action\n"
    s += call("Manage agency / listings / photos", "Owner-authenticated request", "Read/write owned agency and listings", "Records / committed changes", "Agency / listing result", "Update owner portal")
    s += call("Manage bookings / view analytics", "Owner-authorized request", "Query bookings / calendar / aggregates", "Owner-scoped data", "Booking / dashboard result", "Show owner dashboard")
    s += "end\nopt Administrator action\n"
    s += call("Manage users / review agencies", "Admin-role request", "Update user / verification; append audit", "Change committed", "Review result", "Refresh admin queue")
    s += call("Resolve case / inspect audit", "Admin-authorized request", "Read/update support cases / audit", "Case or audit records", "Moderation / dispute result", "Show resolution / audit details")
    s += "end\n"
    s += finish("Owner and administrator flows are alternatives, with separate role and ownership checks.\n"
                "Source: rental-owner/listing/agency controllers, agency review and admin operations controllers.")
    details.append(s)

    s = begin("ridersync-sequence-detail-08", "RiderSync - AI and Media APIs", "AI / Media\\nServices", "Media Files\\nLocal storage", "API client")
    s = s.replace('participant "Website / App" as UI', 'participant "API Tool / App" as UI')
    s += "opt AI route optimization or safety score\nUser -> UI : Submit route points / riding metrics\nactivate UI\nUI -> API : AI API request\nactivate API\nAPI -> API : Validate input; compute heuristic result\nAPI --> UI : Optimized points / safety score\ndeactivate API\nUI --> User : Present result\ndeactivate UI\nend\n"
    s += "opt Image upload\nUser -> UI : Choose JPEG / PNG / WebP\nactivate UI\nUI -> API : Upload image with access token\nactivate API\nAPI -> API : Validate token, file type and size\n"
    s += query("Write generated safe file name", "File saved")
    s += "API --> UI : Media URL\ndeactivate API\nUI --> User : Preview / attach uploaded image\ndeactivate UI\nend\n"
    s += "opt Display stored image\n"
    s += call("Open image", "GET media URL", "Read validated file path", "Image bytes", "Image response", "Render image")
    s += "end\n"
    s += finish("AI handlers compute heuristic results without a database call; media uses its configured directory.\n"
                "The requesting client can be a direct API consumer. No unsupported AI UI is assumed.\n"
                "Source: services/ai-service/main.py and services/media-service/main.go.")
    details.append(s)

    (OUT/"ridersync-sequence-details.puml").write_text("\n".join(details))
    print("Generated main session sequence and", len(details), "detail sheets")


if __name__ == "__main__":
    main()

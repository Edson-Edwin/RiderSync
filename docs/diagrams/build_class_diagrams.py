"""Build source-backed overview and detail PlantUML files (no application changes).

Overview: all implemented feature areas, selected fields/operations for A4.
Details: expanded domain types, services, table-backed models, and client hooks.
Go/Python functions are explicitly shown as modules, not invented OOP classes.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent
MODELS = {}


def model(name, fields=(), methods=(), source="", stereotype="", overview=None):
    MODELS[name] = dict(name=name, fields=list(fields), methods=list(methods),
                        source=source, stereotype=stereotype, overview=overview)


def java(name, area, fields, methods=()):
    package = {"auth": "auth", "ride": "rides", "rental": "rental"}[area]
    source = f"services/{area}-service/src/main/java/com/ridersync/{package}/domain/{name}.java"
    text = (ROOT / source).read_text().split(f"public static class {name}Builder")[0]
    actual = re.findall(r"^\s*private\s+([\w<>?,.]+)\s+(\w+)\s*(?:=[^;]*)?;", text, re.M)
    model(name, [f"- {key} : {typ}" for typ, key in actual], methods, source,
          overview=[f"- {key} : {dict((k,t) for t,k in actual)[key]}" for key in fields])


def service(name, methods, source, overview=None, stereotype="service"):
    model(name, methods=[f"+ {m}(...)" for m in methods], source=source,
          stereotype=stereotype,
          overview=[f"+ {m}(...)" for m in (overview or methods[:3])])


AUTH = "services/auth-service/src/main/java/com/ridersync/auth/"
RIDE = "services/ride-service/src/main/java/com/ridersync/rides/"
RENT = "services/rental-service/src/main/java/com/ridersync/rental/"
java("User", "auth", ["id", "role"], ["+ updateProfile(...)", "+ changePassword(...)"])
java("Motorcycle", "auth", ["id", "userId", "model"])
java("EmergencyContact", "auth", ["userId", "phoneNumber"])
for name in ["RefreshToken", "OtpToken", "PasswordResetToken"]:
    java(name, "auth", [])
MODELS["RefreshToken"]["overview"] = ["- userId : UUID", "- expiresAt : ZonedDateTime"]
service("AuthService", ["register", "verifyOtp", "login", "refreshToken", "confirmPasswordReset", "logout"],
        AUTH+"service/AuthService.java", ["login", "verifyOtp", "refreshToken"])
service("AccountSecurityService", ["setup", "enable", "verifyLogin", "disable", "revoke", "loginAlert", "audit"],
        AUTH+"service/AccountSecurityService.java", ["enable", "revoke", "audit"])
service("AdminOperationsController", ["cases", "update", "audit", "failures"],
        AUTH+"controller/AdminOperationsController.java")
service("AdminAnalyticsService", ["getUserGrowthStats", "getSystemHealth"], AUTH+"service/AdminAnalyticsService.java")
model("SupportCase", ["+ id : UUID", "+ user_id : UUID", "+ category : String", "+ subject : String",
                      "+ reference : String", "+ description : String", "+ status : String", "+ resolution : String"],
      source="services/auth-service/src/main/resources/db/migration/V8__account_security_and_support.sql",
      stereotype="table", overview=["+ user_id : UUID", "+ category : String", "+ status : String"])
model("AuditLog", ["+ id : UUID", "+ actor_id : UUID", "+ action : String", "+ target_id : String",
                   "+ detail : String", "+ created_at : DateTime"], source=MODELS["SupportCase"]["source"], stereotype="table")
model("AccountMfa", ["+ user_id : UUID", "+ secret : String", "+ enabled : Boolean", "+ last_counter : Long",
                    "+ recovery_hashes : String"], source=MODELS["SupportCase"]["source"], stereotype="table")

java("Ride", "ride", ["id", "creatorId", "status"])
java("Waypoint", "ride", ["sequenceOrder", "latitude", "longitude"])
java("RideParticipant", "ride", ["rideId", "userId", "role"])
java("RideLocationSnapshot", "ride", ["rideId", "userId", "observedAt"])
service("RideService", ["createRide", "joinRide", "joinRideByCode", "inviteUser", "acceptParticipant",
                         "startRide", "endRide", "optimizeRideWaypoints", "saveLocationSnapshot"],
        RIDE+"service/RideService.java", ["joinRide", "inviteUser", "optimizeRideWaypoints"])
service("MapRoutingService", ["calculate", "search", "reverse"], RIDE+"service/MapRoutingService.java")
service("JspritOptimizerService", ["optimizeWaypoints"], RIDE+"service/JspritOptimizerService.java")

model("ChatRoom", ["+ RideID : String", "+ CreatorID : String", "+ Title : String", "+ Status : String"],
      source="services/chat-service/main.go", overview=["+ RideID : String", "+ Status : String"])
model("ChatMessage", ["+ ID : String", "+ RideID : String", "+ SenderID : String", "+ Content : String",
                      "+ Metadata : MessageMetadata", "+ Reactions : Map", "+ Pinned : Boolean",
                      "+ Sequence : Long", "+ RecipientCount : Integer", "+ DeliveredCount : Integer",
                      "+ ReadCount : Integer", "+ Timestamp : DateTime"], source="services/chat-service/main.go",
      overview=["+ SenderID : String", "+ Content : String", "+ Pinned : Boolean", "+ Reactions : Map"])
model("MessageMetadata", ["+ ReplyTo : String", "+ Reply : ReplyPreview", "+ Mentions : String[]", "+ Meeting : MeetingPoint"],
      source="services/chat-service/chat_features.go", overview=["+ ReplyTo : String", "+ Mentions : String[]", "+ Meeting : MeetingPoint"])
model("MeetingPoint", ["+ Latitude : Double", "+ Longitude : Double", "+ Name : String"], source=MODELS["MessageMetadata"]["source"])
model("ReplyPreview", ["+ ID : String", "+ Sender : String", "+ Content : String"], source=MODELS["MessageMetadata"]["source"])
model("MessageReceipt", ["+ message_id : String", "+ user_id : String", "+ delivered_at : DateTime", "+ read_at : DateTime"],
      source="services/chat-service/postgres.go", stereotype="table")
model("MessageReaction", ["+ message_id : String", "+ user_id : String", "+ emoji : String"], source="services/chat-service/postgres.go", stereotype="table")
service("ChatStore", ["saveMessage", "messagePage", "recordReceipts", "clearChat", "undelivered"],
        "services/chat-service/chat_memory.go", ["saveMessage", "recordReceipts", "clearChat"])

model("GPSLocation", ["+ UserID : String", "+ RideID : String", "+ Latitude : Double", "+ Longitude : Double",
                      "+ SpeedKmh : Double", "+ Heading : Double", "+ Timestamp : DateTime"],
      source="services/platform/gps.go", overview=["+ RideID : String", "+ UserID : String", "+ Latitude : Double"])
service("GPSStore", ["SaveLocation", "GetNearby", "GetRidePositions"], "services/gps-service/main.go")
service("Hub", ["Register", "Unregister", "Broadcast", "Snapshot"], "services/websocket-service/hub.go")
model("LocationBroadcast", MODELS["GPSLocation"]["fields"]+["+ Accuracy : Double"], source="services/websocket-service/models.go")
service("GPSModule", ["handleCheckOffRoute"], "services/gps-service/main.go", stereotype="module")
service("useRideNavigation", ["start", "stop"], "frontend/src/hooks/useRideNavigation.js", stereotype="client hook")
service("LiveTrackingProvider", ["startTracking", "stopTracking"], "frontend/src/context/LiveTrackingContext.jsx", stereotype="client")
model("_EmergencySosScreenState", methods=["- _copyLocation()", "+ build(...)"],
      source="mobile/lib/screens/emergency_sos_screen.dart", stereotype="client", overview=["+ build(...)"])

java("RentalOwner", "rental", ["userId", "businessName"])
java("Agency", "rental", ["id", "ownerUserId", "verificationStatus"])
java("RentalListing", "rental", ["motorcycleId", "dailyPrice", "status"])
java("Booking", "rental", ["renterUserId", "status", "paymentStatus"])
java("RentalListingPhoto", "rental", ["mediaUrl", "displayOrder"])
service("RentalListingService", ["createListing", "findNearbyActiveListings", "addPhoto", "reorderPhotos", "updateListingStatus"], RENT+"service/RentalListingService.java")
service("BookingService", ["createBooking", "updateBookingStatus", "getMyBookings"], RENT+"service/BookingService.java")
service("RentalOwnerService", ["getDashboard", "getOwnerAnalytics", "getOwnerCalendar"], RENT+"service/RentalOwnerService.java")

model("Event", ["+ ID : UUID", "+ CreatorID : UUID", "+ Title : String", "+ Status : String", "+ Visibility : String",
                "+ StartAt : DateTime", "+ Capacity : Integer", "+ TicketPrice : Double"], ["+ Validate() : error"],
      "services/event-service/internal/domain/event/event.go", overview=["+ ID : UUID", "+ CreatorID : UUID", "+ Status : String"])
model("Attendee", ["+ EventID : UUID", "+ UserID : UUID", "+ Status : String"], source="services/event-service/internal/domain/attendee/attendee.go")
model("Ticket", ["+ ID : UUID", "+ EventID : UUID", "+ UserID : UUID", "+ Status : TicketStatus", "+ QRCodeHash : String", "+ PricePaid : Double"],
      source="services/event-service/internal/domain/ticket/ticket.go", overview=["+ UserID : UUID", "+ Status : TicketStatus"])
service("DiscoveryService", ["DiscoverEvents", "GetStats", "GetPopularLocations"], "services/event-service/internal/application/discovery/discovery_service.go")
service("EventService", ["CreateEvent", "UpdateEvent", "DeleteEvent"], "services/event-service/internal/application/event/event_service.go")
service("TicketService", ["Checkout", "GetMyTickets"], "services/event-service/internal/application/ticket/ticket_service.go")
service("BookmarkRepository", ["AddBookmark", "RemoveBookmark", "IsBookmarked"], "services/event-service/internal/infrastructure/postgres/bookmark_repository.go")

service("RoutingModule", ["handleCalculateRoute", "handleSearch", "handleReverse"], "services/routing-service/main.go", stereotype="module")
service("AiModule", ["optimize_route", "calculate_safety_score"], "services/ai-service/main.py", stereotype="module")
service("MediaModule", ["handleUpload", "handleFile"], "services/media-service/main.go", stereotype="module")
service("NotificationModule", ["processMessages", "handleMessage", "sendHTTPS"], "services/notification-service/main.go", stereotype="module")
model("RoutePoint", ["+ latitude : Float", "+ longitude : Float", "+ location_name : String"], source="services/ai-service/main.py")
model("RouteOptimizationRequest", ["+ waypoints : RoutePoint[]", "+ prefer_scenic : Boolean", "+ avoid_highways : Boolean", "+ region : String"], source="services/ai-service/main.py")
model("SafetyScoreRequest", ["+ average_speed_kmh : Float", "+ max_speed_kmh : Float", "+ hard_braking_count : Integer",
                             "+ rapid_acceleration_count : Integer", "+ night_riding : Boolean", "+ region : String"], source="services/ai-service/main.py")

STYLE = """top to bottom direction
scale max 1400*1950
skinparam dpi 180
skinparam shadowing false
skinparam backgroundColor white
skinparam defaultFontName SansSerif
skinparam defaultFontSize 13
skinparam classFontSize 14
skinparam packageFontSize 15
skinparam ArrowFontSize 11
skinparam classAttributeIconSize 0
skinparam linetype polyline
skinparam nodesep 75
skinparam ranksep 35
skinparam packageStyle rectangle
skinparam classBackgroundColor white
skinparam classHeaderBackgroundColor #EEEEEE
skinparam classBorderColor #333333
skinparam packageBackgroundColor white
skinparam packageBorderColor #777777
skinparam ArrowColor #333333
hide circle
hide empty methods
"""


def declaration(name, detail=False):
    m = MODELS[name]
    stereo = f' <<{m["stereotype"]}>>' if m["stereotype"] else ""
    members = m["fields"] + m["methods"] if detail else (m["overview"] if m["overview"] is not None else m["fields"][:3] + m["methods"][:2])
    return f"' Source: {m['source']}\nclass {name}{stereo} {{\n" + "\n".join("  "+f for f in members) + "\n}\n"


# Each panel uses four adjacent classes and edges that fit inside that panel.
PANELS = [
 ("Accounts and Garage", ["User", "AuthService", "Motorcycle", "EmergencyContact"],
  ['User "1" -down- "0..*" Motorcycle', 'User "1" -down- "0..*" EmergencyContact']),
 ("Rides and Route Planning", ["Ride", "Waypoint", "RideParticipant", "RideService"],
  ['Ride "1" *-right- "0..*" Waypoint', 'Ride "1" -down- "0..*" RideParticipant']),
 ("Ride Group Chat", ["ChatRoom", "ChatStore", "ChatMessage", "MessageMetadata"],
  ['ChatRoom "1" -down- "0..*" ChatMessage', 'ChatMessage "1" *-right- "1" MessageMetadata']),
 ("Live GPS and Realtime", ["GPSStore", "Hub", "GPSLocation", "RideLocationSnapshot"],
  ['GPSStore ..down> GPSLocation']),
 ("Rental Marketplace", ["Agency", "RentalOwner", "RentalListing", "Booking"],
  ['Agency "1" -down- "0..*" RentalListing', 'RentalListing "1" -right- "0..*" Booking']),
 ("Events and Discovery", ["Event", "DiscoveryService", "Attendee", "Ticket"],
  ['Event "1" -down- "0..*" Attendee', 'Event "1" -down- "0..*" Ticket']),
 ("Security, Admin and Support", ["AccountSecurityService", "AdminOperationsController", "RefreshToken", "SupportCase"],
  ['AccountSecurityService ..down> RefreshToken', 'AdminOperationsController ..down> SupportCase']),
 ("Routing, AI, Media and Email", ["RoutingModule", "AiModule", "MediaModule", "NotificationModule"], []),
]

DETAILS = [
 ("Accounts and Garage", ["User", "Motorcycle", "EmergencyContact", "AuthService", "RefreshToken", "OtpToken", "PasswordResetToken"]),
 ("Rides and Navigation", ["Ride", "Waypoint", "RideParticipant", "RideService", "MapRoutingService", "JspritOptimizerService", "useRideNavigation"]),
 ("Ride Group Chat", ["ChatRoom", "ChatMessage", "MessageMetadata", "MeetingPoint", "ReplyPreview", "MessageReceipt", "MessageReaction", "ChatStore"]),
 ("GPS, Realtime and Safety", ["GPSLocation", "GPSStore", "Hub", "LocationBroadcast", "RideLocationSnapshot", "GPSModule", "LiveTrackingProvider", "_EmergencySosScreenState"]),
 ("Rentals", ["RentalOwner", "Agency", "RentalListing", "Booking", "RentalListingPhoto", "RentalListingService", "BookingService", "RentalOwnerService"]),
 ("Events", ["Event", "Attendee", "Ticket", "EventService", "DiscoveryService", "TicketService", "BookmarkRepository"]),
 ("Account Security, Administration and Support", ["AccountSecurityService", "AdminOperationsController", "SupportCase", "AuditLog", "AccountMfa", "AdminAnalyticsService"]),
 ("Routing, AI, Media and Notifications", ["RoutingModule", "AiModule", "MediaModule", "NotificationModule", "RoutePoint", "RouteOptimizationRequest", "SafetyScoreRequest"]),
]


def grid(names, cols=2):
    s = ""
    for idx, name in enumerate(names):
        if idx % cols != cols-1 and idx+1 < len(names):
            s += f"{name} -[hidden]right- {names[idx+1]}\n"
        if idx+cols < len(names):
            s += f"{name} -[hidden]down- {names[idx+cols]}\n"
    return s


def remove_duplicate_layout_edges(text):
    lines = text.splitlines()
    visible = set()
    for line in lines:
        parts = line.split()
        if len(parts) >= 3 and parts[0] in MODELS and parts[-1] in MODELS and "[hidden]" not in line:
            visible.add(frozenset((parts[0], parts[-1])))
    return "\n".join(line for line in lines if not (
        "[hidden]" in line and frozenset((line.split()[0], line.split()[-1])) in visible)) + "\n"


def main():
    overview = "@startuml\n' A4 PORTRAIT, fit to page, 10 mm margins. Current source: 19 October 2026.\n"
    overview += "' All implemented feature areas; selected main classes. See the expanded companion source.\n"
    overview += "title RiderSync - System Class Overview\n" + STYLE
    for idx, (title, names, edges) in enumerate(PANELS):
        overview += f'package "{title}" as P{idx} {{\n'
        overview += "".join(declaration(n) for n in names)
        # Visible adjacent edges replace invisible constraints where applicable.
        overview += grid(names) + "\n".join(edges) + "\n}\n"
    # Anchor actual classes, not package placeholders, to enforce two columns.
    for idx, panel in enumerate(PANELS):
        if idx % 2 == 0:
            overview += f"{panel[1][0]} -[hidden]right- {PANELS[idx+1][1][0]}\n"
        if idx+2 < len(PANELS):
            overview += f"{panel[1][2]} -[hidden]down- {PANELS[idx+2][1][0]}\n"
    overview += """legend bottom
  Cross-panel links use ID fields: RideID -> Ride.id; user/creator/renter/owner/sender IDs -> User.id.
  RentalListing.motorcycleId -> Motorcycle.id; ChatRoom is scoped to a ride and its accepted members.
  Chat: replies, mentions, meeting points, reactions, pins, history, delivery/read receipts and per-user clearing.
  Rentals: agency review, photos, pricing, bookings, owner dashboard/analytics. Events: RSVP and bookmarks.
  Navigation: route/search/reverse, waypoint optimization and voice directions. Safety: manual contact/location actions.
  <<module>> denotes source functions; <<table>> denotes a SQL-backed model. Expanded classes in companion sheets.
  Fields/methods are selected for A4. Paid event checkout is disabled; group VoIP is not implemented in this source.
endlegend
@enduml
"""
    (OUT/"ridersync-class-latest.puml").write_text(remove_duplicate_layout_edges(overview))
    detail_blocks = []
    for idx, (title, names) in enumerate(DETAILS, 1):
        block = f"@startuml ridersync-detail-{idx:02d}\ntitle RiderSync - {title}\n" + STYLE
        block += "".join(declaration(n, detail=True) for n in names) + grid(names)
        # Adjacent visible associations never cross the grid.
        if idx == 1:
            block += 'User "1" -right- "0..*" Motorcycle\n'
        elif idx == 2:
            block += 'Ride "1" *-right- "0..*" Waypoint\n'
        elif idx == 3:
            block += 'ChatRoom "1" -right- "0..*" ChatMessage\nMessageMetadata "1" o-right- "0..1" MeetingPoint\n'
        elif idx == 4:
            block += 'GPSStore ..left> GPSLocation\nHub ..right> LocationBroadcast\n'
        elif idx == 5:
            block += 'RentalListing "1" -right- "0..*" Booking\n'
        elif idx == 6:
            block += 'Event "1" -right- "0..*" Attendee\n'
        elif idx == 7:
            block += 'AdminOperationsController ..left> AccountSecurityService\n'
        block += """legend bottom
  Selected domain fields and business operations; accessors, framework plumbing and repositories omitted.
  Source paths are recorded in the PlantUML comments. ID fields represent associations across services.
  <<module>> = functions; <<table>> = SQL model; client types retain their actual implementation names.
endlegend
@enduml
"""
        detail_blocks.append(remove_duplicate_layout_edges(block))
    (OUT/"ridersync-class-details.puml").write_text("\n".join(detail_blocks))
    print(f"Overview: {sum(len(p[1]) for p in PANELS)} classes/modules in {len(PANELS)} feature areas")
    print(f"Details: {sum(len(d[1]) for d in DETAILS)} types across {len(DETAILS)} A4 sheets")


if __name__ == "__main__":
    main()

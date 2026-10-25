"""Current RiderSync component structure, with source-backed dependency views."""
from pathlib import Path

OUT = Path(__file__).resolve().parent
STYLE = """top to bottom direction
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 14
skinparam componentStyle uml2
skinparam componentBackgroundColor white
skinparam componentBorderColor #333333
skinparam packageBackgroundColor white
skinparam packageBorderColor #777777
skinparam packageStyle rectangle
skinparam ArrowColor #333333
skinparam ArrowFontSize 12
skinparam nodesep 55
skinparam ranksep 45
skinparam linetype polyline
"""


def comp(alias, label, kind=""):
    stereo = f" <<{kind}>>" if kind else ""
    return f'component "{label}" as {alias}{stereo}\n'


def page(name, title, body, sources, scope):
    return (f"@startuml {name}\n' Current source checked: 20 October 2026.\n"
            f"' Source: {sources}\n' A4 portrait, 10 mm margins.\n"
            f"title {title}\n{STYLE}{body}\nlegend bottom\n  "
            + scope.replace("\n", "\n  ") + "\nendlegend\n@enduml\n")


def grid(names, cols=2):
    lines = []
    for i, name in enumerate(names):
        if i % cols < cols - 1 and i + 1 < len(names):
            lines.append(f"{name} -[hidden]right- {names[i+1]}")
        if i + cols < len(names):
            lines.append(f"{name} -[hidden]down- {names[i+cols]}")
    return "\n".join(lines) + "\n"


def panel(alias, title, root_label, dependencies):
    """Small tree of real dependencies; repeated supplier nodes are logical references."""
    root = alias + "Root"
    text = f'package "{title}" as {alias} {{\n' + comp(root, root_label)
    children = []
    for i, (label, edge) in enumerate(dependencies):
        child = f"{alias}Dep{i}"
        text += comp(child, label)
        text += f"{root} .down.> {child} : {edge}\n"
        children.append(child)
    text += grid(children) + "}\n"
    return text, root, children


def main():
    body = comp("Web", r"Web Application\nReact / Vite")
    body += comp("Mobile", r"Mobile Application\nFlutter / Dart")
    body += comp("Gateway", r"API Gateway\nNginx - shared API mode")
    body += "Web .down.> Gateway : HTTP / realtime\nMobile .down.> Gateway : HTTP / realtime\n"
    body += 'package "Backend Services" as Backend {\n'
    services = [
        ("Auth", r"Auth Service\nAccounts, security and admin"),
        ("Ride", r"Ride Service\nRides, members and routes"),
        ("Rental", r"Rental Service\nAgencies, listings and bookings"),
        ("Event", r"Event Service\nDiscovery, RSVP and bookmarks"),
        ("Chat", r"Chat Service\nRide chat, reactions and receipts"),
        ("GPS", r"GPS Service\nLocations, proximity and off-route"),
        ("Realtime", r"Websocket Service\nLive ingest, SSE and positions"),
        ("Routing", r"Routing Service\nRoutes, search and reverse lookup"),
        ("AI", r"AI Service\nRoute / safety heuristics"),
        ("Media", r"Media Service\nImage uploads and retrieval"),
        ("Notification", r"Notification Service\nEmail event consumer"),
    ]
    body += "".join(comp(a, label.split(r"\n")[0]) for a, label in services)
    body += grid([a for a, _ in services], cols=3) + "}\n"
    body += 'package "Data Stores and Providers" as Infrastructure {\n'
    suppliers = [
        ("Postgres", r"PostgreSQL / PostGIS\nService data and outbox records"),
        ("Redis", r"Redis\nShared locations, cache and security"),
        ("Kafka", r"Kafka\nEvents / optional GPS transport"),
        ("Files", r"Media Directory\nConfigured image file storage"),
        ("Maps", r"Route / Geocoding Providers\nGraphHopper / ORS, OSRM, Photon"),
        ("Email", r"Email Provider\nHTTPS API / SMTP by configuration"),
    ]
    body += "".join(comp(a, label) for a, label in suppliers)
    body += grid([a for a, _ in suppliers]) + "}\n"
    body += "Gateway .down.> Backend : API routes\nBackend .down.> Infrastructure : grouped dependencies\n"
    body += "Gateway -[hidden]down- Auth\nNotification -[hidden]down- Postgres\n"
    main_view = page("ridersync-component-latest", "RiderSync - Component Diagram", body,
        "gateway/nginx.conf; frontend/src/apiRouting.js; mobile/lib/core/network/api_client.dart; services/*; docker-compose.yml",
        "All 11 backend services are shown. Group arrows summarize dependencies.\n"
        "Gateway mode is shown; configured split web URLs can bypass Nginx.\n"
        "Notifications consume events; email and GPS transport vary by configuration.\n"
        "Per-service links and alternative delivery paths are expanded in the detail sheets.")
    (OUT / "ridersync-component-latest.puml").write_text(main_view)
    details = []

    body = ""
    panels = []
    for args in [
        ("Accounts", "Accounts and Security", "Auth Service", [
            (r"Auth PostgreSQL\nUsers, sessions, cases, outbox", "persistence"),
            (r"Redis\nRevocation / limits / legacy OTP", "security state"),
            (r"Kafka\nUnless direct email handles topic", "outbox publish")]),
        ("Rentals", "Rental Marketplace", "Rental Service", [
            (r"Rental PostgreSQL / PostGIS\nAgencies, listings and bookings", "persistence"),
            (r"Kafka\nRental domain events", "outbox publish")]),
        ("Events", "Event Discovery and Participation", "Event Service", [
            (r"Events PostgreSQL / PostGIS\nEvents, RSVP, bookmarks, tickets", "persistence"),
            (r"Redis\nDiscovery cache", "cache"),
            (r"Kafka\nWhen broker is configured", "outbox publish")]),
    ]:
        p, root, leaves = panel(*args); body += p; panels.append((root, leaves))
    for (root, leaves), (next_root, _) in zip(panels, panels[1:]):
        body += f"{leaves[-1]} -[hidden]down- {next_root}\n"
    details.append(page("ridersync-component-detail-01", "RiderSync - Business API Dependencies", body,
        "AuthService; AccountSecurityService; OutboxEventProcessor; rental OutboxScheduler; event cmd/server/main.go",
        "Dashed arrow: client component depends on the target component.\n"
        "Supplier boxes are logical references; database separation follows deployment configuration.\n"
        "Direct auth email delivery is expanded on the notification sheet."))

    body = ""; panels = []
    for args in [
        ("RideData", "Ride Persistence and Cache", "Ride Service", [
            (r"Ride PostgreSQL / PostGIS\nRides, members and snapshots", "persistence"),
            (r"Redis\nRoute matrix cache", "cache")]),
        ("RideAPIs", "User Lookup and Route Providers", "Ride Service", [
            (r"Auth Service\nUser lookup / profile batches", "HTTP"),
            (r"Route / Geocoding Providers\nGraphHopper / ORS and Photon", "HTTP")]),
        ("RideLogic", "Optimization and Events", "Ride Service", [
            (r"Jsprit Optimizer\nIn-process Java library", "library calls"),
            (r"Kafka\nOutbox / user.created listener", "publish / consume")]),
    ]:
        p, root, leaves = panel(*args); body += p; panels.append((root, leaves))
    for (root, leaves), (next_root, _) in zip(panels, panels[1:]):
        body += f"{leaves[-1]} -[hidden]down- {next_root}\n"
    details.append(page("ridersync-component-detail-02", "RiderSync - Ride and Navigation Components", body,
        "RideService; MapRoutingService; GraphHopperClient; GraphHopperMatrixService; JspritOptimizerService; AuthServiceClient; UserEventConsumer",
        "Repeated Ride Service boxes are views of the same application component.\n"
        "Its route APIs can serve configured web split-URL routing requests.\n"
        "Jsprit runs in the Ride Service process; it is not another deployed microservice.\n"
        "The standalone Go Routing Service is expanded on the supporting-API sheet."))

    body = ""; panels = []
    for args in [
        ("Chat", "Ride Group Chat", "Chat Service", [
            (r"Ride Service\nAccepted membership / room context", "HTTP authorization"),
            (r"Chat PostgreSQL\nMessages, receipts, reactions, clears", "persistence / notices")]),
        ("Tracking", "Realtime Tracking", r"Websocket Service\nIngest + HTTP / SSE", [
            (r"Ride Service\nAccepted ride membership", "HTTP authorization"),
            (r"Redis\nShared latest locations", "shared state"),
            (r"Kafka\nride-telemetry; Kafka mode only", "publish")]),
        ("GPS", "GPS Queries and Telemetry", "GPS Service", [
            (r"Ride Service\nMembership and waypoints", "HTTP authorization / route"),
            (r"Redis\nLocations and proximity data", "shared state"),
            (r"Kafka\nKafka telemetry mode only", "consume")]),
    ]:
        p, root, leaves = panel(*args); body += p; panels.append((root, leaves))
    for (root, leaves), (next_root, _) in zip(panels, panels[1:]):
        body += f"{leaves[-1]} -[hidden]down- {next_root}\n"
    details.append(page("ridersync-component-detail-03", "RiderSync - Chat, GPS and Realtime Components", body,
        "chat main/security/postgres/events; gps main/security; websocket main/ingest/hub; platform/gps.go",
        "Repeated Ride / Redis / Kafka boxes refer to the same logical dependencies.\n"
        "Chat SSE sends change notices; clients fetch authorized message content.\n"
        "Tracking supports shared Redis or Kafka telemetry according to configuration.\n"
        "Historical ride snapshots are written separately through Ride Service APIs."))

    body = ""; panels = []
    for args in [
        ("Routing", "Standalone Routing API", "Routing Service", [
            (r"OSRM / Photon\nRoute engine / geocoding", "HTTP"),
            (r"Redis\nRoute cache / limits", "cache"),
            (r"Kafka\nroute_calculated_events", "publish")]),
        ("Media", "Media API", "Media Service", [
            (r"Media Directory\nConfigured local / mounted files", "read / write")]),
        ("AI", "AI API", r"AI Service\nFastAPI", [
            (r"Heuristic Functions\nRoute ordering / riding risk score", "in-process calls")]),
    ]:
        p, root, leaves = panel(*args); body += p; panels.append((root, leaves))
    for (root, leaves), (next_root, _) in zip(panels, panels[1:]):
        body += f"{leaves[-1]} -[hidden]down- {next_root}\n"
    details.append(page("ridersync-component-detail-04", "RiderSync - Supporting API Components", body,
        "services/routing-service/main.go; services/media-service/main.go; services/ai-service/main.py",
        "OSRM and Photon are the standalone Go Routing Service's current providers.\n"
        "AI computation uses in-process functions; no AI database is assumed.\n"
        "Media validates image uploads and serves the configured media directory."))

    body = 'package "Kafka Notification Path" as BrokerPath {\n'
    body += comp("AuthOutbox", r"Auth Outbox Processor\nDefault broker path")
    body += comp("Broker", r"Kafka\nOTP / reset / sign-in topics")
    body += comp("Notifier", r"Notification Service\nEvent consumer and retries")
    body += comp("Mail", r"Email Provider\nHTTPS API or SMTP")
    body += comp("DLQ", r"Kafka Dead-letter Topic\nnotification.dlq")
    body += "AuthOutbox .down.> Broker : publish\nNotifier .up.> Broker : consume\n"
    body += "Notifier .down.> Mail : send email\nNotifier .right.> DLQ : failed delivery\n}\n"
    body += 'package "Render Profile: Direct Auth Email" as DirectPath {\n'
    body += comp("DirectAuth", r"Auth Outbox Processor\nRenderEmailDelivery enabled")
    body += comp("Pending", r"Auth PostgreSQL\nPending email outbox rows")
    body += comp("DirectMail", r"HTTPS Email Provider\nConfigured Brevo-compatible endpoint")
    body += "DirectAuth .down.> Pending : read / update\nDirectAuth .down.> DirectMail : HTTPS delivery\n}\n"
    body += "Mail -[hidden]down- DirectAuth\nPending -[hidden]right- DirectMail\n"
    details.append(page("ridersync-component-detail-05", "RiderSync - Notification Delivery Components", body,
        "auth OutboxEventProcessor.java, RenderEmailDelivery.java; notification main.go, email.go",
        "The two panels are alternative email-delivery configurations.\n"
        "Direct auth email applies only to supported topics with the Render direct-email profile.\n"
        "Other outbox topics still use Kafka. Provider acceptance does not confirm inbox delivery."))

    (OUT / "ridersync-component-details.puml").write_text("\n".join(details))
    print(f"Generated component overview and {len(details)} dependency sheets")


if __name__ == "__main__":
    main()

"""Deployment views from active hosting templates and the full Compose alternative.

These are configuration diagrams, not claims about live provider health.
"""
from pathlib import Path
from deployment_sample_overview import overview

OUT = Path(__file__).resolve().parent
STYLE = """top to bottom direction
skinparam dpi 180
skinparam backgroundColor white
skinparam shadowing false
skinparam defaultFontName SansSerif
skinparam defaultFontSize 16
skinparam legendFontSize 12
skinparam nodeStereotypeFontSize 11
skinparam ArrowFontSize 12
skinparam nodeBackgroundColor white
skinparam nodeBorderColor #333333
skinparam artifactBackgroundColor white
skinparam artifactBorderColor #555555
skinparam frameBackgroundColor white
skinparam frameBorderColor #777777
skinparam nodesep 30
skinparam ranksep 15
skinparam linetype polyline
"""


def grid(names, cols=2):
    result = []
    for i, name in enumerate(names):
        if i % cols < cols - 1 and i + 1 < len(names):
            result.append(f"{name} -[hidden]right- {names[i+1]}")
        if i + cols < len(names):
            result.append(f"{name} -[hidden]down- {names[i+cols]}")
    return "\n".join(result) + "\n"


def runtime(alias, label, artifact, kind="executionEnvironment"):
    return (f'node "{label}" as {alias} <<{kind}>> {{\n'
            f'  artifact "{artifact}" as {alias}Artifact\n}}\n')


def deployed(alias, label):
    return f'artifact "{label}" as {alias}\n'


def page(name, title, body, source, notes):
    return (f"@startuml {name}\n' Source checked: 20 October 2026.\n"
            f"' Source: {source}\n' A4 portrait export with 10 mm margins.\n"
            f"title {title}\n{STYLE}{body}\nlegend bottom\n  "
            + notes.replace("\n", "\n  ") + "\nendlegend\n@enduml\n")


def main():
    body = runtime("Vercel", r"Vercel\nStatic hosting / CDN", r"frontend/dist\nindex.html + assets", "cloudPlatform")
    body += runtime("Browser", r"Client Device\nDesktop / mobile browser", r"React SPA\nExecuted in browser", "device")
    body += 'frame "API Hosting - Separate Cloud Platforms" as APIs {\n'
    body += 'node "Render - Frankfurt\\nSix separate Docker service instances" as Render <<cloudPlatform>> {\n'
    hosted = [
        ("Auth", r"ridersync-auth\nDocker / Java 21", "app.jar"),
        ("Ride", r"ridersync-rides\nDocker / Java 21", "app.jar"),
        ("Rental", r"ridersync-rentals\nDocker / Java 21", "app.jar"),
        ("Event", r"ridersync-events\nDocker / Debian", "event-service"),
        ("Chat", r"ridersync-chat\nDocker / Alpine", "/service"),
        ("Realtime", r"ridersync-realtime\nDocker / Alpine", "/service"),
    ]
    body += "".join(deployed(alias, label.split(r"\n")[0] + r"\n" + artifact)
                    for alias, label, artifact in hosted)
    body += grid([item[0] for item in hosted], cols=3) + "}\n"
    body += runtime("GPS", r"Catalyst AppSail - GPS\nLinux AMD64 / configured port 9000", r"/service\nTELEMETRY_MODE=redis", "cloudPlatform")
    body += "Realtime -[hidden]down- GPS\n}\n"
    body += 'node "Aiven - Managed Data Services" as Aiven <<cloudPlatform>> {\n'
    body += 'node "PostgreSQL / PostGIS" as Postgres <<managedDatabase>>\n'
    body += 'node "Valkey\\nShared state / cache" as Valkey <<managedCache>>\n'
    body += 'node "Kafka\\nDomain event topics" as Kafka <<managedBroker>>\n'
    body += grid(["Postgres", "Valkey", "Kafka"], cols=3) + "}\n"
    body += 'frame "External HTTPS Providers" as Providers {\n'
    body += 'node "OpenRouteService" as ORS <<externalService>>\n'
    body += 'node "Photon" as Photon <<externalService>>\n'
    body += 'node "Brevo Email API" as Email <<externalService>>\n'
    body += grid(["ORS", "Photon", "Email"], cols=3) + "}\n"
    body += "Vercel -right- Browser : HTTPS - assets\n"
    body += "Browser -down- APIs : HTTPS / SSE / WSS\n"
    body += "APIs -down- Aiven : TLS\n"
    body += "APIs -down- Providers : HTTPS\n"
    body += "Browser -[hidden]down- Auth\nGPS -[hidden]down- Postgres\nKafka -[hidden]down- ORS\n"
    main_chart = page("ridersync-deployment-latest", "RiderSync - Hosted Deployment Diagram", body,
        "render.hybrid.production.yaml; deploy/catalyst/.env.example; frontend/vercel.json; docs/HYBRID_DEPLOYMENT.md; services/*/Dockerfile",
        "Configured hybrid topology: six Render containers and one Catalyst GPS container.\n"
        "Web requests use separate service URLs; no Nginx gateway is required in this profile.\n"
        "Group links summarize communication paths. GPS uses Valkey and rides HTTPS, not SQL / Kafka.\n"
        "Auth sends email directly; telemetry uses Valkey. This view describes configuration.")
    (OUT / "ridersync-deployment-hosted-details.puml").write_text(
        main_chart.replace("@startuml ridersync-deployment-latest", "@startuml ridersync-deployment-hosted-details"))
    (OUT / "ridersync-deployment-latest.puml").write_text(overview())

    body = 'node "Client Device\\nWeb Browser / Flutter App" as Client <<device>>\n'
    body += 'node "Docker Host" as Host <<device>> {\n'
    body += 'node "Docker Engine\\nroadsync_network - bridge" as Engine <<executionEnvironment>> {\n'
    body += 'node "Frontend Container\\nNginx :80 / host :3001\\nReact dist + nginx.conf" as Frontend <<executionEnvironment>>\n'
    body += 'node "Gateway Container\\nNginx :80 / host :8001\\ngateway/nginx.conf" as Gateway <<executionEnvironment>>\n'
    body += 'frame "Application Docker Images - One Container per Service" as Apps {\n'
    full = [
        ("DAuth", "auth-service :8081", r"app.jar\nJava 21"),
        ("DRide", "ride-service :8082", r"app.jar\nJava 21"),
        ("DRental", "rental-service :8080", r"app.jar\nJava 21"),
        ("DEvent", "event-service :8090", "event-service"),
        ("DChat", "chat-service :8085", "/service"),
        ("DGPS", "gps-service :8083", "/service"),
        ("DRealtime", "websocket-service :8084", "/service"),
        ("DRouting", "routing-service :8087", "routing-service"),
        ("DAI", "ai-service :8086", r"main.py\nPython / Uvicorn"),
        ("DMedia", "media-service :8088", r"media-service\nmedia_data at /app/uploads"),
        ("DNotification", "notification-service :8089", "/service"),
    ]
    body += "".join(deployed(alias, label + r"\n" + artifact) for alias, label, artifact in full)
    body += grid([item[0] for item in full], cols=3) + "}\n"
    body += 'frame "Data and Broker Containers" as Stores {\n'
    body += 'node "PostgreSQL / PostGIS :5432\\npostgres_data volume" as DPG <<executionEnvironment>>\n'
    body += 'node "Redis :6379\\nredis_data mount" as DRedis <<executionEnvironment>>\n'
    body += 'node "Kafka :29092" as DKafka <<executionEnvironment>>\n'
    body += 'node "ZooKeeper :2181" as DZK <<executionEnvironment>>\n'
    body += grid(["DPG", "DRedis", "DKafka", "DZK"]) + "}\n"
    body += "Frontend -down- Gateway : HTTP / realtime proxy\n"
    body += "Gateway -down- Apps : HTTP / SSE / WebSocket\n"
    body += "Apps -down- Stores : SQL / Redis / Kafka\n"
    body += "DKafka -right- DZK : coordinator\n"
    body += "Gateway -[hidden]down- DAuth\nDNotification -[hidden]down- DPG\n"
    body += "}\n}\nClient -down- Host : HTTP :3001 web / :8001 API\n"
    body += "Client -[hidden]down- Frontend\n"
    alternative = page("ridersync-deployment-docker", "RiderSync - Docker Deployment Alternative", body,
        "docker-compose.yml; frontend/nginx.conf; gateway/nginx.conf; services/*/Dockerfile",
        "Separate full-stack profile from docker-compose.yml; all 11 service images are shown.\n"
        "Flutter uses a configured API base at gateway port 8001; browser assets use port 3001.\n"
        "Group links summarize paths. Chat uses memory unless DB_URL configures PostgreSQL.\n"
        "Routing / email providers are external configuration; GraphHopper is not provisioned by this file.")
    (OUT / "ridersync-deployment-docker.puml").write_text(alternative)
    print("Generated configured hybrid deployment and full Docker alternative")


if __name__ == "__main__":
    main()

Phase 0 — Foundations (1–2 weeks)
Finalize ERD with PostGIS geometry columns (user location, ride routes, stop points)
OpenAPI contracts for Phase 1 endpoints
Repo structure, Docker Compose dev environment, CI skeleton
Provision PostgreSQL + PostGIS, Redis, Kafka locally
Phase 1 — Identity and data core
Auth module: JWT, OAuth2, password reset, email verification
User Management: profiles, motorcycle details, documents, emergency contacts
(Structure covered above — same modules/auth/, modules/users/ pattern)
Phase 2 — Open geospatial infrastructure

This is the phase your new stack changes the most. Build it as its own isolated module, tested end-to-end before Ride Management touches it.

2.1 — Get OSM data flowing

Download a region extract from Geofabrik (not the full planet file — pick your country/state)
Load it into PostgreSQL/PostGIS using osm2pgsql or imposm3
This raw OSM-in-PostGIS layer feeds routing, geocoding, and tiles — do it once, correctly, first

2.2 — Routing engine: pick GraphHopper or Valhalla, not both

Both consume the same OSM extract and expose a routing API — running both means double the infra for no benefit
GraphHopper: easier setup, good default motorcycle profile support, Java-based
Valhalla: more flexible custom costing (avoid unpaved roads, weight for twisty roads), steeper setup
Recommendation: stand up GraphHopper first (faster to get working), evaluate Valhalla later if you need finer route-preference control
Wrap it behind your own modules/routing/ service so the rest of the app never calls GraphHopper/Valhalla directly — this is what lets you swap engines later without touching Ride Management

2.3 — Geocoding: pick one of Nominatim, Photon, or Pelias

Nominatim: the reference OSM geocoder, heaviest to self-host, good for reverse geocoding
Photon: built on Elasticsearch, much faster for search-as-you-type autocomplete, lighter than Nominatim
Pelias: most complex to run (multiple microservices — libpostal, placeholder, interpolation), best result quality, overkill unless geocoding quality is a core differentiator
Recommendation: start with Photon for rider-facing address search (speed matters for UX), add Nominatim only if you need precise reverse-geocoding for SOS location lookup
Same wrapper pattern: modules/geocoding/ hides which engine is behind it

2.4 — Map rendering: pick MapLibre GL JS or OpenLayers

MapLibre GL JS: vector tiles, smoother pan/zoom, better mobile performance, this is what most OSM-based commercial apps use in 2026
OpenLayers: more mature for complex GIS operations (drawing tools, layer switching, WMS/WFS support), heavier
Recommendation: MapLibre GL JS for the rider-facing map (it's what your Flutter side will pair with too), keep OpenLayers only if Club/Event Admin dashboards need advanced GIS editing tools later

2.5 — Tile serving

Self-hosted TileServer-GL or Martin serving vector tiles generated from your OSM extract (via tilemaker or planetiler)

2.6 — Validate the full loop

Geocode an address → get coordinates → request a route → render it on MapLibre → confirm ETA looks sane
Phase 3 — Ride Management
Ride CRUD, invitations, lifecycle
Multi-stop route creation calling modules/routing/
ETA calculation from the routing engine's response
Phase 4 — Live Tracking
WebSocket location broadcast
Redis for live-position cache, Kafka for durable ride-event stream
PostGIS spatial queries: nearby riders, off-route detection (ST_DWithin, ST_Distance)
Phase 5 — Communication
Group chat, announcements, notifications
Phase 6 — Voice Communication
LiveKit: join/leave, mute/unmute
Phase 7 — Media & Storage
MinIO for photos, documents
Phase 8 — MVP hardening
Load test WebSocket/Kafka path and the routing engine under concurrent ride requests
Security review
Deploy: Docker Compose or Kubernetes, NGINX in front
Phase 9 — Phase 2 features

Club Management → Event Management → Emergency/Safety (SOS, reuses PostGIS nearest-rider queries) → AI Assistant → Analytics → Admin → Monitoring (Prometheus, Grafana, ELK)

Phase 10 — Production scale-out
Kubernetes if load demands it
CDN for vector tiles and static assets
Backups for PostGIS, routing, and geocoding data stores
Full observability dashboards

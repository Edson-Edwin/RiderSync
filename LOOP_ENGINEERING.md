# 🔄 RiderSync - Loop Engineering & Geospatial Pipeline Architecture

This document details the continuous feedback loop, persistence architecture, and scheduled update pipeline for RiderSync's India OpenStreetMap (OSM) routing engine and spatial telemetry services.

---

## 🏗️ 1. Continuous Geospatial & Telemetry Loop

RiderSync operates an end-to-end event-driven loop that feeds rider telemetry back into route optimization and group safety scoring:

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                            RiderSync Live Loop                              │
│                                                                             │
│   ┌──────────────────────┐               ┌──────────────────────────────┐   │
│   │ Rider Telemetry GPS  │──────────────>│  Go GPS Ingestion Microservice  │   │
│   │ (Mobile / WebSocket) │               │   (Haversine + Distance Math)│   │
│   └──────────────────────┘               └──────────────┬───────────────┘   │
│              ▲                                          │                   │
│              │                                          ▼                   │
│   ┌──────────┴───────────┐               ┌──────────────────────────────┐   │
│   │ WebSocket / SSE Live │<──────────────│ GraphHopper OSM Engine       │   │
│   │ Tracking Broadcast   │               │ (Turn-by-Turn + Waypoints)   │   │
│   └──────────────────────┘               └──────────────┬───────────────┘   │
│                                                         │                   │
│                                                         ▼                   │
│                                          ┌──────────────────────────────┐   │
│                                          │  FastAPI AI Analytics        │   │
│                                          │  (India Highway Limit Scoring│   │
│                                          └──────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 💾 2. GraphHopper Graph Persistence Strategy

To eliminate expensive OSM parsing on service startup, GraphHopper uses host-mounted volume persistence:

- **Mounted Volume**: `./data/osm` on host maps to `/data` in container `roadsync_graphhopper`.
- **Primary OpenStreetMap Artifact**: `/data/data.pbf` (Geofabrik India extract ~1.7 GB).
- **Compiled Graph Cache**: `/data/data.pbf-gh` (Generated compiled spatial graph).

### Cold Boot vs Warm Boot Performance

| Boot Type | Description | Index Time | Memory Overhead |
| :--- | :--- | :--- | :--- |
| **Cold Boot (Initial)** | First run or after graph cache invalidation | ~3 to 5 mins (OSM parsing) | ~2 GB RAM |
| **Warm Boot (Persisted)** | Uses pre-compiled `/data/data.pbf-gh` | **< 3 seconds** | ~1 GB RAM |

---

## ⏰ 3. Scheduled OSM Update Engine (`scripts/update_osm_graph.py`)

Geofabrik updates OpenStreetMap extracts daily. RiderSync features an automated update script that can be triggered via Cron or CI/CD pipelines.

### Execution Workflow
1. **Atomic Download**: Downloads fresh `india-latest.osm.pbf` into a `.tmp` file to prevent partial reads during live traffic.
2. **Atomic Swap**: Replaces `./data/osm/data.pbf` with the newly fetched PBF.
3. **Cache Invalidation**: Safely purges legacy `./data/osm/data.pbf-gh` graph directory.
4. **Container Restart**: Triggers `docker restart roadsync_graphhopper` to initiate bg re-indexing.

### Manual Execution Command
```bash
python3 scripts/update_osm_graph.py
```

### Scheduled Cron Automation (Weekly Update at 2:00 AM UTC every Sunday)
Add to system crontab (`crontab -e`):
```cron
0 2 * * 0 /usr/bin/python3 /home/edson/Edson/ridersync/scripts/update_osm_graph.py >> /var/log/ridersync_osm_update.log 2>&1
```

---

## 🛡️ 4. Fallback & Resilience Engineering

If GraphHopper is temporarily re-indexing or unreachable during container restart:

1. **Spring Boot `GraphHopperClient.java`**: Automatically catches HTTP timeouts/errors and gracefully falls back to real-time Haversine geodesic distance calculation.
2. **PostgreSQL PostGIS**: Provides spatial bounding-box checks (`is_within_india_bounding_box`) for waypoint validation.
3. **FastAPI AI Service**: Dynamically tunes safety feedback based on regional speed limit thresholds (e.g. Indian national highway limit of 100 km/h).

---

## 🧪 5. Validation Checklist

- [x] **Graph Persistence Volume**: Confirmed `./data/osm` retains both PBF and `-gh` cache.
- [x] **Graph Update Script**: `scripts/update_osm_graph.py` created and tested.
- [x] **Python Unit Tests**: `backend/tests/test_india_enhancements.py` passing.
- [x] **Java Unit Tests**: `AuthServiceTest` & `RideServiceTest` passing.
- [x] **Go Service Unit Tests**: `gps-service`, `websocket-service`, and `chat-service` passing.

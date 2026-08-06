# RiderSync — Intelligent Motorcycle Group Riding Platform

RiderSync is a real-time motorcycle group riding platform unifying ride planning, dynamic route updates, live participant tracking, and multi-channel communication (voice & chat).

## Tech Stack Overview

- **Backend**: FastAPI (Python), SQLAlchemy, AsyncPG, Pydantic
- **Databases & Cache**: PostgreSQL (with PostGIS extension), Redis
- **Event Streaming**: Apache Kafka
- **Geospatial Engines**: GraphHopper (Routing), Photon/Nominatim (Geocoding), MapLibre GL JS (Map rendering)
- **Object Storage**: MinIO (local dev) / AWS S3
- **Web Frontend**: React.js
- **Mobile App**: Flutter

## Getting Started

### Local Infrastructure Setup

Ensure Docker and Docker Compose are installed, then run:

```bash
docker compose up -d
```

This starts:
- PostgreSQL + PostGIS on `localhost:5432`
- Redis on `localhost:6379`
- Apache Kafka on `localhost:9092`
- MinIO Object Store on `localhost:9000` (Console on `localhost:9001`)

### Running Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

API documentation will be available at `http://localhost:8000/docs`.

## Documentation

- 🚀 [Production Deployment Guide](deployment.md) — Comprehensive guide for single-server Docker Compose, Cloud Managed Services (AWS/GCP), Kubernetes, Nginx, SSL, and DB backup strategies.
- 📖 [Local Running & Verification Guide](RUNNING_GUIDE.md) — Step-by-step developer guide for local setup, testing, and running backend, frontend, and mobile apps.


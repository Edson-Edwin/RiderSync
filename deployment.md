# 🚀 RiderSync - Production Deployment Guide

A comprehensive, production-grade deployment guide for **RiderSync** — an intelligent motorcycle group riding platform featuring real-time telemetry, routing, geocoding, live participant tracking, and multi-channel communication.

---

## 📑 Table of Contents

1. [System Architecture & Infrastructure](#-system-architecture--infrastructure)
2. [Hardware & Software Prerequisites](#-hardware--software-prerequisites)
3. [Environment Configuration & Security Tokens](#-environment-configuration--security-tokens)
4. [Deployment Option A: Production Docker Compose Stack (VPS / Single Server)](#-deployment-option-a-production-docker-compose-stack)
5. [Deployment Option B: Cloud-Native Managed Services (AWS / GCP / Vercel)](#-deployment-option-b-cloud-native-managed-services)
6. [Deployment Option C: Kubernetes (k8s) Deployment](#-deployment-option-c-kubernetes-k8s-deployment)
7. [Nginx Reverse Proxy & SSL (Let's Encrypt / Certbot)](#-nginx-reverse-proxy--ssl-lets-encrypt--certbot)
8. [Geospatial Engines Setup (GraphHopper & Photon)](#-geospatial-engines-setup-graphhopper--photon)
9. [Database Migrations & Disaster Recovery](#-database-migrations--disaster-recovery)
10. [Web Frontend & Mobile App Production Release Builds](#-web-frontend--mobile-app-production-release-builds)
11. [Monitoring, Health Checks & Observability](#-monitoring-health-checks--observability)
12. [Security Hardening Checklist](#-security-hardening-checklist)
13. [Troubleshooting & Maintenance](#-troubleshooting--maintenance)

---

## 🏗️ System Architecture & Infrastructure

RiderSync relies on a microservices-capable, event-driven architecture.

```text
                               ┌──────────────────────────────────────────────┐
                               │               HTTPS / WSS Clients            │
                               │  React Web App  │  Flutter Mobile (iOS/Android) │
                               └──────────────────────┬───────────────────────┘
                                                      │
                                                      ▼
                               ┌──────────────────────────────────────────────┐
                               │           Nginx Reverse Proxy / SSL          │
                               └──────────────────────┬───────────────────────┘
                                                      │
                                                      ▼
                               ┌──────────────────────────────────────────────┐
                               │            FastAPI Backend Cluster           │
                               │          (Uvicorn / Gunicorn Workers)        │
                               └──────┬───────────────┼───────────────┬───────┘
                                      │               │               │
            ┌─────────────────────────┴─┐     ┌───────┴──────┐   ┌────┴────────────────────────┐
            │                           │     │              │   │                             │
            ▼                           ▼     ▼              ▼   ▼                             ▼
┌───────────────────────┐   ┌───────────────┐   ┌──────────┐   ┌─────────────────┐   ┌──────────────────┐
│ PostgreSQL + PostGIS  │   │  Redis Cache  │   │  Kafka   │   │ MinIO / AWS S3  │   │ Routing & Geo    │
│  (Spatial DB & Auth)  │   │ (Live Status) │   │ (Events) │   │ (Media Storage) │   │ GraphHopper/Photon│
└───────────────────────┘   └───────────────┘   └──────────┘   └─────────────────┘   └──────────────────┘
```

### Component Breakdown

| Component | Technology | Default Port | Production Role |
| :--- | :--- | :--- | :--- |
| **API Backend** | FastAPI (Python 3.11+) | `8000` | REST & WebSocket API, Async Business Logic |
| **Database** | PostgreSQL 15 + PostGIS 3.3 | `5432` | Relational & Geospatial Storage |
| **Cache & Pub/Sub** | Redis 7 | `6379` | In-memory spatial tracking & session caching |
| **Event Streaming** | Apache Kafka 7.5 + Zookeeper | `9092` | High-throughput telemetry streaming |
| **Object Storage** | MinIO / AWS S3 | `9000` / `9001` | Profile avatars, ride GPX tracks, uploaded media |
| **Routing Engine** | GraphHopper | `8989` | Turn-by-turn motorcycle route generation |
| **Geocoding Engine** | Photon / Nominatim | `2322` | Forward/Reverse spatial address search |
| **Web Frontend** | React 18 + Vite | `80` / `443` | Web dashboard & ride management interface |
| **Mobile App** | Flutter 3.x | Native | iOS & Android rider client application |

---

## 💻 Hardware & Software Prerequisites

### Production Host Requirements (Recommended Minimum)

- **CPU**: 4 vCPUs (8 vCPUs recommended if self-hosting GraphHopper & Photon OSM indexes)
- **RAM**: 8 GB RAM minimum (16 GB recommended for full geospatial engine caching)
- **Disk**: 50 GB NVMe SSD space (expandable depending on OpenStreetMap region size and MinIO media)
- **OS**: Ubuntu 22.04 LTS / 24.04 LTS, Debian 12, or AlmaLinux 9

### Installed Software Tools

- **Docker Engine**: `v24.0+`
- **Docker Compose**: `v2.20+` (`docker compose` plugin)
- **OpenSSL**: For secret key generation
- **Git**: `2.34+`

---

## 🔑 Environment Configuration & Security Tokens

Copy `.env.example` to `.env` in the project root:

```bash
cp .env.example .env
```

### Critical Production Environment Variables

Edit `.env` and configure production parameters. **Never deploy with default development secrets!**

```ini
# ==============================================================================
# General Application Settings
# ==============================================================================
APP_NAME=RiderSync
ENVIRONMENT=production
# Generate strong secret using: openssl rand -hex 32
SECRET_KEY=e839f82d1c9e83f2a1b94d7c0f123456789abcdef0123456789abcdef0123456
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=1440

# Allowed CORS Origins (Comma-separated HTTPS domain origins)
CORS_ORIGINS=https://ridersync.yourdomain.com,https://api.ridersync.yourdomain.com

# ==============================================================================
# Database Configuration (PostgreSQL + PostGIS)
# ==============================================================================
POSTGRES_SERVER=postgres
POSTGRES_PORT=5432
POSTGRES_USER=ridersync_prod_user
POSTGRES_PASSWORD=SUPER_STRONG_DATABASE_PASSWORD_987#!
POSTGRES_DB=ridersync_prod_db

# ==============================================================================
# Redis Cache & Event Bus
# ==============================================================================
REDIS_URL=redis://redis:6379/0

# ==============================================================================
# Apache Kafka Message Broker
# ==============================================================================
KAFKA_BOOTSTRAP_SERVERS=kafka:29092

# ==============================================================================
# Open Geospatial Engines
# ==============================================================================
GRAPHHOPPER_URL=http://graphhopper:8989
PHOTON_URL=http://photon:2322

# ==============================================================================
# Object Storage (MinIO or AWS S3)
# ==============================================================================
S3_ENDPOINT_URL=http://minio:9000
S3_ACCESS_KEY=PRODUCTION_S3_ACCESS_KEY_321
S3_SECRET_KEY=PRODUCTION_S3_SECRET_KEY_999
S3_BUCKET_NAME=ridersync-media-prod
```

---

## 🐳 Deployment Option A: Production Docker Compose Stack

This is the recommended deployment pattern for single-instance virtual private servers (AWS EC2, DigitalOcean Droplet, Hetzner Cloud).

### 1. Create Production Docker Compose (`docker-compose.prod.yml`)

Create a production compose file in the repository root:

```yaml
version: '3.8'

services:
  postgres:
    image: postgis/postgis:15-3.3
    container_name: ridersync_postgres
    restart: always
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    volumes:
      - postgres_prod_data:/var/lib/postgresql/data
    networks:
      - ridersync_prod_net
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 5

  redis:
    image: redis:7-alpine
    container_name: ridersync_redis
    restart: always
    command: redis-server --maxmemory 512mb --maxmemory-policy volatile-lru --appendonly yes
    volumes:
      - redis_prod_data:/data
    networks:
      - ridersync_prod_net
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 5

  zookeeper:
    image: confluentinc/cp-zookeeper:7.5.0
    container_name: ridersync_zookeeper
    restart: always
    environment:
      ZOOKEEPER_CLIENT_PORT: 2181
      ZOOKEEPER_TICK_TIME: 2000
    networks:
      - ridersync_prod_net

  kafka:
    image: confluentinc/cp-kafka:7.5.0
    container_name: ridersync_kafka
    restart: always
    depends_on:
      - zookeeper
    environment:
      KAFKA_BROKER_ID: 1
      KAFKA_ZOOKEEPER_CONNECT: zookeeper:2181
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: INTERNAL:PLAINTEXT
      KAFKA_ADVERTISED_LISTENERS: INTERNAL://kafka:29092
      KAFKA_INTER_BROKER_LISTENER_NAME: INTERNAL
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1
    networks:
      - ridersync_prod_net

  minio:
    image: minio/minio:latest
    container_name: ridersync_minio
    restart: always
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: ${S3_ACCESS_KEY}
      MINIO_ROOT_PASSWORD: ${S3_SECRET_KEY}
    volumes:
      - minio_prod_data:/data
    networks:
      - ridersync_prod_net

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    container_name: ridersync_backend
    restart: always
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    env_file:
      - .env
    environment:
      - POSTGRES_SERVER=postgres
      - REDIS_URL=redis://redis:6379/0
      - KAFKA_BOOTSTRAP_SERVERS=kafka:29092
    ports:
      - "127.0.0.1:8000:8000"
    networks:
      - ridersync_prod_net
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8000/health"]
      interval: 15s
      timeout: 5s
      retries: 3

  frontend:
    build:
      context: ./frontend
      dockerfile: Dockerfile
    container_name: ridersync_frontend
    restart: always
    ports:
      - "127.0.0.1:3000:80"
    networks:
      - ridersync_prod_net

volumes:
  postgres_prod_data:
  redis_prod_data:
  minio_prod_data:

networks:
  ridersync_prod_net:
    driver: bridge
```

### 2. Dockerfile for Web Frontend

Create `frontend/Dockerfile` to compile React assets and serve them via Nginx:

```dockerfile
# Stage 1: Build static assets
FROM node:18-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: Serve with Lightweight Nginx
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
```

Create `frontend/nginx.conf`:

```nginx
server {
    listen 80;
    server_name localhost;

    location / {
        root /usr/share/nginx/html;
        index index.html index.htm;
        try_files $uri $uri/ /index.html;
    }

    error_page 500 502 503 504 /50x.html;
    location = /50x.html {
        root /usr/share/nginx/html;
    }
}
```

### 3. Launching the Production Stack

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

---

## ☁️ Deployment Option B: Cloud-Native Managed Services

For high availability and multi-region scalability, deploy components to managed cloud services:

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                          Cloud Provider (AWS / GCP)                         │
│                                                                             │
│  ┌─────────────────────────┐                 ┌───────────────────────────┐  │
│  │   Vercel / Cloudflare   │                 │      AWS ECS Fargate      │  │
│  │      (Web Frontend)     │                 │   (FastAPI Backend Cluster)│  │
│  └────────────┬────────────┘                 └─────────────┬─────────────┘  │
│               │                                            │                │
│               └──────────────────────┬─────────────────────┘                │
│                                      │                                      │
│  ┌──────────────────┐  ┌─────────────┴───────┐  ┌────────────────────────┐ │
│  │  AWS RDS PostGIS │  │ AWS ElastiCache     │  │ AWS MSK / Confluent    │ │
│  │   (Database)     │  │   (Redis Cache)     │  │    (Kafka Streaming)   │ │
│  └──────────────────┘  └─────────────────────┘  └────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

1. **Database**: AWS RDS PostgreSQL with PostGIS extension (`CREATE EXTENSION postgis;`).
2. **Cache**: AWS ElastiCache for Redis (Cluster mode enabled).
3. **Event Streaming**: AWS Managed Streaming for Apache Kafka (MSK) or Confluent Cloud.
4. **Media Storage**: AWS S3 Bucket configured with private access policies and CloudFront CDN distribution.
5. **Backend Service**: AWS ECS Fargate or DigitalOcean App Platform running `backend/Dockerfile`.
6. **Frontend**: Vercel or Netlify connected to `frontend/` directory with `BUILD_COMMAND="npm run build"` and `OUTPUT_DIR="dist"`.

---

## ☸️ Deployment Option C: Kubernetes (k8s) Deployment

For enterprise deployments on Kubernetes (EKS / GKE / AKS):

### Backend Deployment Blueprint (`k8s/backend-deployment.yaml`)

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ridersync-backend
  labels:
    app: ridersync-backend
spec:
  replicas: 3
  selector:
    matchLabels:
      app: ridersync-backend
  template:
    metadata:
      labels:
        app: ridersync-backend
    spec:
      containers:
      - name: backend
        image: your-registry.com/ridersync-backend:latest
        imagePullPolicy: Always
        ports:
        - containerPort: 8000
        envFrom:
        - configMapRef:
            name: ridersync-config
        - secretRef:
            name: ridersync-secrets
        livenessProbe:
          httpGet:
            path: /health
            port: 8000
          initialDelaySeconds: 15
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /health
            port: 8000
          initialDelaySeconds: 5
          periodSeconds: 5
        resources:
          requests:
            memory: "256Mi"
            cpu: "250m"
          limits:
            memory: "512Mi"
            cpu: "1000m"
---
apiVersion: v1
kind: Service
metadata:
  name: ridersync-backend-svc
spec:
  type: ClusterIP
  ports:
  - port: 8000
    targetPort: 8000
  selector:
    app: ridersync-backend
```

---

## 🌐 Nginx Reverse Proxy & SSL (Let's Encrypt / Certbot)

Install Nginx and Certbot on your host server to terminate SSL and route incoming web & API traffic.

### 1. Install Nginx and Certbot

```bash
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx
```

### 2. Configure Nginx Server Block (`/etc/nginx/sites-available/ridersync`)

```nginx
server {
    server_name ridersync.yourdomain.com api.ridersync.yourdomain.com;

    # Redirect HTTP to HTTPS
    listen 80;
    listen [::]:80;

    return 301 https://$host$request_uri;
}

# Web Frontend Server Block
server {
    listen 443 ssl http2;
    server_name ridersync.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/ridersync.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ridersync.yourdomain.com/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}

# API Backend Server Block
server {
    listen 443 ssl http2;
    server_name api.ridersync.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/ridersync.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ridersync.yourdomain.com/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    # Allow larger body payload for avatar/gpx file uploads
    client_max_body_size 25M;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### 3. Provision Let's Encrypt Certificates

```bash
sudo ln -s /etc/nginx/sites-available/ridersync /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d ridersync.yourdomain.com -d api.ridersync.yourdomain.com
```

---

## 🗺️ Geospatial Engines Setup (GraphHopper & Photon)

RiderSync features route optimization and reverse geocoding using **GraphHopper** and **Photon**.

### 1. Download OpenStreetMap Data (.osm.pbf)

Choose your desired geographical region from [Geofabrik](https://download.geofabrik.de/):

```bash
mkdir -p data/osm
cd data/osm
wget https://download.geofabrik.de/north-america/us/california-latest.osm.pbf
```

### 2. Pre-Warm Routes & Import Spatial Data

Use the included python scripts in [`scripts/`](file:///home/edson/Edson/ridersync/scripts):

```bash
cd backend
source venv/bin/activate

# Execute OSM import
python ../scripts/osm_importer.py --file ../data/osm/california-latest.osm.pbf

# Pre-warm routing cache
python ../scripts/prewarm_routes.py
```

---

## 💾 Database Migrations & Disaster Recovery

### Running Database Migrations in Production

Schema migrations are managed by Alembic in [`backend/alembic`](file:///home/edson/Edson/ridersync/backend/alembic).

When starting the container via [`backend/entrypoint.sh`](file:///home/edson/Edson/ridersync/backend/entrypoint.sh), migrations run automatically:

```bash
# Manual migration trigger if required:
docker exec -it ridersync_backend alembic upgrade head
```

### Automated Database Backup Script

Create `/usr/local/bin/ridersync_backup.sh`:

```bash
#!/usr/bin/env bash
set -e

BACKUP_DIR="/var/backups/ridersync"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
FILENAME="${BACKUP_DIR}/postgis_backup_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"

echo "Starting PostGIS database dump..."
docker exec -t ridersync_postgres pg_dump -U ridersync -d ridersync_db | gzip > "${FILENAME}"

# Retain backups for 14 days
find "${BACKUP_DIR}" -type f -name "*.sql.gz" -mtime +14 -delete

echo "Backup complete: ${FILENAME}"
```

Make executable and add to crontab:

```bash
chmod +x /usr/local/bin/ridersync_backup.sh
(crontab -l 2>/dev/null; echo "0 3 * * * /usr/local/bin/ridersync_backup.sh >> /var/log/ridersync_backup.log 2>&1") | crontab -
```

### Database Restoration

```bash
gunzip -c /var/backups/ridersync/postgis_backup_20260806_030000.sql.gz | docker exec -i ridersync_postgres psql -U ridersync -d ridersync_db
```

---

## 📱 Web Frontend & Mobile App Production Release Builds

### 1. Web Frontend Production Build

From [`frontend/`](file:///home/edson/Edson/ridersync/frontend):

```bash
cd frontend
npm install
npm run build
```

The output bundle is generated in `frontend/dist`.

### 2. Mobile App (Flutter) Release Builds

From [`mobile/`](file:///home/edson/Edson/ridersync/mobile):

Update production API URL in [`mobile/lib/services/api_service.dart`](file:///home/edson/Edson/ridersync/mobile/lib/services/api_service.dart):

```dart
static String baseUrl = 'https://api.ridersync.yourdomain.com';
```

#### Build Android APK / App Bundle (.aab):
```bash
cd mobile
flutter pub get
flutter build appbundle --release
# Output location: build/app/outputs/bundle/release/app-release.aab
```

#### Build iOS IPA (macOS required):
```bash
cd mobile
flutter pub get
flutter build ipa --release
# Output location: build/ios/archive/Runner.xcarchive
```

---

## 📊 Monitoring, Health Checks & Observability

### 1. API Health Endpoint Check

```bash
curl -I https://api.ridersync.yourdomain.com/health
```

Expected HTTP Response:
```http
HTTP/2 200 
content-type: application/json
x-response-time-ms: 1.45
x-content-type-options: nosniff
x-frame-options: DENY

{"status":"ok","app":"RiderSync","env":"production","timestamp":1786035645.12}
```

### 2. Container Health & Logs Inspection

```bash
# View active container health statuses
docker compose -f docker-compose.prod.yml ps

# Follow application logs in real-time
docker logs -f --tail=100 ridersync_backend
```

---

## 🔒 Security Hardening Checklist

- [x] **HTTPS Enforcement**: Disable raw HTTP traffic via Nginx 301 redirects.
- [x] **Strong Secret Keys**: Enforce 32+ byte random hex string for `SECRET_KEY`.
- [x] **Strict CORS Origins**: Whitelist only trusted frontend domain origins in `.env`.
- [x] **Security Headers Enabled**: Middleware in [`app/main.py`](file:///home/edson/Edson/ridersync/backend/app/main.py#L53-L64) sends `X-Content-Type-Options`, `X-Frame-Options`, and `X-XSS-Protection`.
- [x] **Non-Root Database User**: Database accounts must not run under superuser `postgres`.
- [x] **MinIO Console Protection**: Change default credentials `minioadmin:minioadmin`.
- [x] **Firewall Setup (`ufw`)**: Block external access to ports `5432`, `6379`, `9092`, `2181`, `9000` from public interface.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

---

## 🛠️ Troubleshooting & Maintenance

### 1. Database Connection Refused (`asyncpg.exceptions.CannotConnectNowError`)
- Ensure PostGIS container is healthy: `docker inspect --format='{{json .State.Health}}' ridersync_postgres`.
- Verify database password in `.env` matches `POSTGRES_PASSWORD`.

### 2. Mobile App Cannot Connect to Backend
- Confirm server was bound to `0.0.0.0` and not `127.0.0.1`.
- Verify cellular/Wi-Fi devices can reach host via public HTTPS endpoint.

### 3. Kafka Broker Connection Issues
- Ensure `KAFKA_ADVERTISED_LISTENERS` matches the internal docker network name (`INTERNAL://kafka:29092`).

---

*For further assistance or feature development, refer to [`RUNNING_GUIDE.md`](file:///home/edson/Edson/ridersync/RUNNING_GUIDE.md) and [`README.md`](file:///home/edson/Edson/ridersync/README.md).*

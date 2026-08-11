# 🧪 RiderSync Microservices — Comprehensive Manual Testing Guide

This guide provides complete, step-by-step instructions to manually test and validate **all polyglot microservices** in the RiderSync architecture, both through the **NGINX API Gateway (`http://localhost:8000`)** and via direct microservice endpoints.

---

## 📋 Prerequisites & Setup

Ensure all infrastructure services and microservices are running via Docker Compose:

```bash
docker compose up -d --build
```

### Microservice Port Reference & Gateway Routes

| Microservice | Direct Port | Gateway Route Prefix | Language / Framework |
| :--- | :--- | :--- | :--- |
| **API Gateway** | `8000` | `/` (Reverse Proxy) | NGINX |
| **User & Auth Service** | `8081` | `/api/v1/auth/`, `/api/v1/users/` | Java 21 / Spring Boot 3 |
| **Ride Management Service** | `8082` | `/api/v1/rides/` | Java 21 / Spring Boot 3 |
| **GPS Telemetry Service** | `8083` | `/api/v1/gps/` | Go 1.22 |
| **WebSocket/SSE Live Tracking** | `8084` | `/ws/tracking` | Go 1.22 |
| **Group Chat Service** | `8085` | `/api/v1/chat/` | Go 1.22 |
| **AI & Analytics Service** | `8086` | `/api/v1/ai/` | Python 3.11 / FastAPI |

---

## 🌐 End-to-End Microservice Validation Suite (via API Gateway `http://localhost:8000`)

You can perform all tests using `curl`, Postman, or any REST client targeting `http://localhost:8000`.

---

### 🔑 1. User & Auth Microservice (`auth-service`)

#### Test 1.1: Register a New Rider
```bash
curl -X POST http://localhost:8000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "rider1@example.com",
    "password": "SecurePassword123!",
    "fullName": "Alex Rider",
    "phoneNumber": "+15551234567"
  }'
```
- **Expected Result**: `HTTP 200 OK` returning `accessToken` and user details.
- **Action**: Save the `accessToken` value into an environment variable:
  ```bash
  export TOKEN="<paste_access_token_here>"
  ```

#### Test 1.2: Login User
```bash
curl -X POST http://localhost:8000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "rider1@example.com",
    "password": "SecurePassword123!"
  }'
```
- **Expected Result**: `HTTP 200 OK` returning fresh `accessToken`.

#### Test 1.3: Fetch Profile (`/api/v1/users/me`)
```bash
curl -X GET http://localhost:8000/api/v1/users/me \
  -H "Authorization: Bearer $TOKEN"
```
- **Expected Result**: `HTTP 200 OK` returning profile for `"Alex Rider"`.

#### Test 1.4: Add Motorcycle to Garage
```bash
curl -X POST http://localhost:8000/api/v1/users/me/motorcycles \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "make": "Yamaha",
    "model": "MT-09",
    "year": 2024,
    "licensePlate": "RID-99",
    "color": "Matte Black",
    "displacementCc": 890,
    "isPrimary": true
  }'
```
- **Expected Result**: `HTTP 200 OK` returning created motorcycle object with generated `id`.

#### Test 1.5: Add Emergency Contact
```bash
curl -X POST http://localhost:8000/api/v1/users/me/emergency-contacts \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Sarah Conner",
    "relationship": "Sister",
    "phoneNumber": "+15559876543"
  }'
```
- **Expected Result**: `HTTP 200 OK` returning saved emergency contact.

---

### 🏍️ 2. Ride Management Microservice (`ride-service`)

#### Test 2.1: Create a Group Ride with Multi-Stop Waypoints
```bash
curl -X POST http://localhost:8000/api/v1/rides \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Coastal Highway Run",
    "description": "Weekend group ride along the coast.",
    "startLocationName": "San Francisco",
    "endLocationName": "Santa Cruz",
    "waypoints": [
      {
        "sequenceOrder": 1,
        "locationName": "San Francisco Start",
        "latitude": 37.7749,
        "longitude": -122.4194,
        "isStopover": false
      },
      {
        "sequenceOrder": 2,
        "locationName": "Half Moon Bay Scenic Rest",
        "latitude": 37.4636,
        "longitude": -122.4286,
        "isStopover": true
      },
      {
        "sequenceOrder": 3,
        "locationName": "Santa Cruz Finish",
        "latitude": 36.9741,
        "longitude": -122.0308,
        "isStopover": false
      }
    ]
  }'
```
- **Expected Result**: `HTTP 200 OK` returning created ride with `totalDistanceKm` and `estimatedDurationMin` calculated via **GraphHopper**.
- **Action**: Save the returned ride `id`:
  ```bash
  export RIDE_ID="<paste_ride_id_here>"
  ```

#### Test 2.2: Get All Rides
```bash
curl -X GET http://localhost:8000/api/v1/rides
```
- **Expected Result**: `HTTP 200 OK` returning an array of published rides.

#### Test 2.3: Join Ride as Participant
```bash
curl -X POST http://localhost:8000/api/v1/rides/$RIDE_ID/join \
  -H "Authorization: Bearer $TOKEN"
```
- **Expected Result**: `HTTP 200 OK` returning participant assignment (`role`: `"RIDER"`).

#### Test 2.4: Get Ride Participants
```bash
curl -X GET http://localhost:8000/api/v1/rides/$RIDE_ID/participants
```
- **Expected Result**: `HTTP 200 OK` listing all joined riders.

---

### 📍 3. GPS Telemetry Microservice (`gps-service`)

#### Test 3.1: Ingest Live GPS Location Update
```bash
curl -X POST http://localhost:8000/api/v1/gps/location \
  -H "Content-Type: application/json" \
  -d '{
    "user_id": "rider-101",
    "ride_id": "'"$RIDE_ID"'",
    "latitude": 37.7749,
    "longitude": -122.4194,
    "speed_kmh": 65.5,
    "heading": 180.0
  }'
```
- **Expected Result**: `HTTP 202 Accepted` returning `{"status": "ingested", "user_id": "rider-101"}`.

#### Test 3.2: Query Nearby Riders
```bash
curl -X POST http://localhost:8000/api/v1/gps/nearby \
  -H "Content-Type: application/json" \
  -d '{
    "latitude": 37.7750,
    "longitude": -122.4190,
    "radius_km": 5.0
  }'
```
- **Expected Result**: `HTTP 200 OK` returning list of active riders within the 5 km radius.

---

### 📡 4. Live Telemetry & Tracking SSE Stream (`websocket-service`)

#### Test 4.1: Subscribe to Real-Time Telemetry Stream
In one terminal window, connect to the Server-Sent Events (SSE) live tracking endpoint:
```bash
curl -N "http://localhost:8000/ws/tracking?ride_id=$RIDE_ID"
```

#### Test 4.2: Broadcast Location Event
In a second terminal window, trigger a position broadcast:
```bash
curl -X POST http://localhost:8000/api/v1/ws/broadcast \
  -H "Content-Type: application/json" \
  -d '{
    "ride_id": "'"$RIDE_ID"'",
    "user_id": "rider-101",
    "latitude": 37.4636,
    "longitude": -122.4286,
    "speed_kmh": 82.0,
    "heading": 195.0
  }'
```
- **Expected Result**: The first terminal window immediately streams the incoming location event:
  `data: {"ride_id":"...","user_id":"rider-101","latitude":37.4636,"longitude":-122.4286,"speed_kmh":82,"heading":195}`

---

### 💬 5. Group Chat Microservice (`chat-service`)

#### Test 5.1: Send Group Chat Message
```bash
curl -X POST http://localhost:8000/api/v1/chat/messages \
  -H "Content-Type: application/json" \
  -d '{
    "ride_id": "'"$RIDE_ID"'",
    "sender_id": "rider-101",
    "content": "Gas stop in 5 miles at Half Moon Bay!"
  }'
```
- **Expected Result**: `HTTP 201 Created` returning the saved message payload with timestamp.

#### Test 5.2: Get Ride Chat Room History
```bash
curl -X GET "http://localhost:8000/api/v1/chat/messages?ride_id=$RIDE_ID"
```
- **Expected Result**: `HTTP 200 OK` returning all messages sent to that ride room.

---

### 🧠 6. AI & Analytics Microservice (`ai-service`)

#### Test 6.1: Route Optimization Suggestion
```bash
curl -X POST http://localhost:8000/api/v1/ai/optimize-route \
  -H "Content-Type: application/json" \
  -d '{
    "waypoints": [
      {"latitude": 37.7749, "longitude": -122.4194},
      {"latitude": 36.9741, "longitude": -122.0308}
    ],
    "prefer_scenic": true,
    "avoid_highways": false
  }'
```
- **Expected Result**: `HTTP 200 OK` returning optimized route waypoints and recommendation details.

#### Test 6.2: Calculate Rider Safety Score
```bash
curl -X POST http://localhost:8000/api/v1/ai/safety-score \
  -H "Content-Type: application/json" \
  -d '{
    "average_speed_kmh": 72.5,
    "max_speed_kmh": 115.0,
    "hard_braking_count": 1,
    "rapid_acceleration_count": 2,
    "night_riding": false
  }'
```
- **Expected Result**: `HTTP 200 OK` returning `safety_score` (e.g. `91.0`), `risk_level` (`"LOW"`), and feedback list.

---

## 🔍 Database Schema-per-Service Verification

To verify that each microservice maintains schema isolation in PostgreSQL:

```bash
docker exec -it roadsync_postgres psql -U roadsync -d roadsync_db -c "\dn"
```
- **Expected Output**:
  ```text
  List of schemas
     Name     |  Owner   
  ------------+----------
   auth_schema| roadsync
   chat_schema| roadsync
   public     | roadsync
   rides_schema| roadsync
  ```

Inspect tables in specific microservice schemas:
```bash
# Auth Service Tables
docker exec -it roadsync_postgres psql -U roadsync -d roadsync_db -c "\dt auth_schema.*"

# Ride Service Tables
docker exec -it roadsync_postgres psql -U roadsync -d roadsync_db -c "\dt rides_schema.*"
```

---

## 🩺 Direct Microservice Health Checks

You can also test microservice health endpoints directly:

```bash
# Auth Service Health
curl http://localhost:8081/actuator/health

# Ride Service Health
curl http://localhost:8082/actuator/health

# GPS Service Health
curl http://localhost:8083/health

# WebSocket Service Health
curl http://localhost:8084/health

# Chat Service Health
curl http://localhost:8085/health

# AI Service Health
curl http://localhost:8086/health
```

# 🚀 RiderSync - How to Run & Verify Progress (Phases 0 & 1)

This guide provides step-by-step instructions to launch the **RiderSync** infrastructure, run the backend API server, execute automated tests, launch the React Web Frontend, and run the **Flutter Mobile App**.

---

## 📋 Prerequisites

Ensure you have the following installed on your system:
- **Docker** & **Docker Compose** (for Phase 0 services: PostGIS, Redis, Kafka, MinIO)
- **Python 3.10+** (Python 3.14 recommended)
- **Node.js 18+ & npm** (for Web Frontend)
- **Flutter SDK (3.0.0+)** & target runtime tools (Android Studio / Android SDK, Xcode for iOS on macOS, or Chrome browser)
- **cURL** or **Postman** / Browser (for testing API endpoints)

---

## 🛠️ Step 1: Set Up Environment Variables

From the project root directory:

```bash
cd /home/edson/Edson/ridersync
cp .env.example .env
```

The default values in `.env` match the Docker Compose configuration and default ports.

---

## 🐳 Step 2: Start Infrastructure Services (Phase 0)

Launch PostgreSQL with PostGIS, Redis, Kafka, Zookeeper, and MinIO:

**If using `docker-compose` or `podman-compose`:**
```bash
docker-compose up -d
# OR (if using Podman on Linux):
podman-compose up -d
```

Verify all containers are up and running:
```bash
docker ps
# OR for Podman:
podman ps
```

You should see:
- `roadsync_postgres` on port `5432`
- `roadsync_redis` on port `6379`
- `roadsync_kafka` on port `9092`
- `roadsync_zookeeper` on port `2181`
- `roadsync_minio` on ports `9000` (API) & `9001` (Web Console)

---

## 🐍 Step 3: Set Up Backend Virtual Environment

Navigate to the `backend/` directory, create a Python virtual environment, and install all required dependencies:

```bash
cd backend

# Create virtual environment
python3 -m venv venv

# Activate virtual environment:
# For Bash / Zsh:
source venv/bin/activate
# For Fish shell:
source venv/bin/activate.fish

# Install backend dependencies
pip install -r requirements.txt
```

---

## 🧪 Step 4: Run Automated Verification Tests

Run the automated test suite covering **Phase 0** and **Phase 1** (Auth, User Profiles, Motorcycles, Emergency Contacts, Password Reset):

```bash
PYTHONPATH=. pytest tests/test_phase1.py -v
```

Expected output:
```text
============================= test session starts ==============================
tests/test_phase1.py::test_auth_and_user_lifecycle PASSED              [100%]
============================== 1 passed in 1.99s ===============================
```

---

## 🚀 Step 5: Start Backend API Server

Run the FastAPI development server with auto-reload:

```bash
PYTHONPATH=. uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The server will initialize database tables automatically on startup.

---

## 💻 Step 6: Start Phase 1 Web Frontend Client

Navigate to the `frontend/` directory and start the Vite React development server:

```bash
cd /home/edson/Edson/ridersync/frontend

# Start frontend app
npm run dev
```

Open your browser at:
👉 **`http://localhost:3000`**

You will be greeted by the **RiderSync Phase 1 Web Application** featuring:
- 🔑 **Authentication Screen**: Sign In, Registration, and Password Reset Modal.
- 🏍️ **Motorcycle Garage**: Card grid displaying bikes, specs, and Primary bike badges with Add/Edit/Delete modals.
- 🚨 **Emergency Contacts**: Card grid with direct phone links and Add/Edit/Remove modals.
- 👤 **Profile & Security**: Rider name, phone, avatar URL editor, and password updating.

---

## 📱 Step 7: Start Mobile App (Flutter)

The RiderSync mobile application is built using **Flutter** (Dart) and connects to the FastAPI backend server.

### 7.1 Navigate & Install Dependencies

From the project root, navigate to the `mobile/` directory and fetch the Flutter packages:

```bash
cd /home/edson/Edson/ridersync/mobile

# Fetch Flutter dependencies
flutter pub get
```

---

### 7.2 Configure Backend API Base URL

The mobile app communicates with the FastAPI backend. You must configure the API base URL in [`mobile/lib/services/api_service.dart`](file:///home/edson/Edson/ridersync/mobile/lib/services/api_service.dart) based on your target platform:

```dart
// Location: mobile/lib/services/api_service.dart
static String baseUrl = 'http://localhost:8000';
```

- 🤖 **Android Emulator**: Change `baseUrl` to `'http://10.0.2.2:8000'` (since Android emulator routes `10.0.2.2` to host computer `localhost`).
- 🍎 **iOS Simulator / Web (Chrome)**: Keep `baseUrl` as `'http://localhost:8000'`.
- 📲 **Physical Device (Android/iOS)**: Change `baseUrl` to your computer's local Wi-Fi IP address (e.g., `'http://192.168.1.100:8000'`). Ensure the backend server was started with `--host 0.0.0.0`.

---

### 7.3 Detect Devices & Launch Application

1. **List Available Target Devices**:
   ```bash
   flutter devices
   ```

2. **Run on Chrome Browser (Flutter Web)**:
   ```bash
   flutter run -d chrome
   ```

3. **Run on Android Emulator / Connected Device**:
   ```bash
   # Run on default connected Android device/emulator
   flutter run -d android

   # Or run on a specific device ID listed by 'flutter devices':
   flutter run -d <device_id>
   ```

4. **Run on iOS Simulator (macOS)**:
   ```bash
   # Open iOS Simulator
   open -a Simulator

   # Run Flutter app on simulator
   flutter run -d iPhone
   ```

---

### 7.4 Mobile App Features & Verification

Once launched, the mobile application provides 5 primary screens via a dark-themed bottom navigation bar:

- 🔑 **Authentication Screen**: Toggle between **Sign In** and **Sign Up** to acquire a JWT token and authenticate session.
- 🗺️ **Map & Routing Tab**: Interactive map viewer, geocoding address search bar, and waypoint route calculation via GraphHopper.
- 🏁 **Rides Tab**: Group ride listing, active ride joining, participant list, and ride creation modal.
- 🏍️ **Garage Tab**: View motorcycle collection, bike specifications (Make, Model, Year, Engine CC), and add new bikes.
- 🚨 **Emergency SOS Tab**: Instant red emergency SOS trigger button and list of linked emergency contacts.
- 👤 **Profile Tab**: View active user details (Email, Name, Phone), theme configuration, and account logout.

---

### 7.5 Static Analysis & Widget Tests (Optional)

Run static code analysis and tests for the mobile codebase:

```bash
# Code linting & analysis
flutter analyze

# Execute widget and unit tests
flutter test
```

---

## 🌐 Step 8: Interactive Testing via Swagger UI

Open your browser and navigate to:
👉 **`http://localhost:8000/docs`**

### Recommended Manual Testing Sequence:
1. **Register a User**: `POST /api/v1/auth/register`
   - Pass email, password, full_name, phone_number.
   - Copy the returned `access_token`.
2. **Authorize Swagger**:
   - Click the **Authorize** button at the top right of Swagger UI.
   - Paste the `access_token` into the Bearer token field and click Authorize.
3. **Get Rider Profile**: `GET /api/v1/users/me`
4. **Add Motorcycle**: `POST /api/v1/users/me/motorcycles`
   - Pass make, model, year, license plate, color, engine_cc.
5. **Add Emergency Contact**: `POST /api/v1/users/me/emergency-contacts`
   - Pass name, relationship, phone_number.
6. **Request Password Reset**: `POST /api/v1/auth/password-reset-request`
7. **Confirm Password Reset**: `POST /api/v1/auth/password-reset-confirm`

---

## 🔍 Step 9: Verify Running Infrastructure Services

### 1. PostgreSQL + PostGIS Database
```bash
docker exec -it roadsync_postgres psql -U roadsync -d roadsync_db -c "\dt"
```
*You should see tables: `users`, `motorcycles`, `emergency_contacts`, `password_reset_tokens`.*

### 2. Redis Live Cache
```bash
docker exec -it roadsync_redis redis-cli ping
```
*Returns `PONG`.*

### 3. MinIO Object Storage Console
Open in browser:
👉 **`http://localhost:9001`**
- **Access Key**: `minioadmin`
- **Secret Key**: `minioadmin`

---

## 🛑 Step 10: Stopping Services

To stop the backend or frontend servers, press `Ctrl + C` in your terminal.

To stop Docker infrastructure containers:
```bash
docker compose down
```
*(Add `-v` if you also wish to wipe database volumes).*


# Local development

Run commands from the repository root unless a block begins with `cd`. Use Node.js 22 for the frontend. The backend QA runner requires Python 3, a discoverable Flutter SDK, and Docker with build support. A frontend unit test needs only Node.js, npm and installed frontend dependencies.

## Make a frontend change

```sh
cd frontend
npm ci
npm test -- --maxWorkers=1 src/lib/offlineRidePack.test.js
npm run dev -- --host 127.0.0.1 --strictPort
```

Open `http://127.0.0.1:3000`. Vite proxies both `/api` and `/ws` to `http://localhost:8001`. Keep public API overrides empty when developing through this proxy. The [frontend environment template](../frontend/.env.example) lists overrides for separately hosted services. Values prefixed with `VITE_` are visible to the browser.

For stock Compose, see the [local database layout, upgrade procedure and road engine settings](LOCAL_DATABASE.md).

## Connect to a disposable test backend

For real sign-in, bookings and ride membership with local test data, run the backend QA lane. It builds the service images, starts the isolated stack, seeds accounts and runs HTTP contract tests. Allow time and memory for Docker on the first build. Run this lane separately from emulator and browser suites on a laptop.

```sh
python3 mobile/tool/qa.py backend
python3 mobile/tool/local_device_backend.py health
```

The gateway for this stack listens on loopback port **18001**. For an interactive browser session, start a fresh fixture stack with the Vite origin allowed. The first command below removes the disposable test records from the preceding QA run. The next reuses its built images and seeds fresh accounts.

```sh
python3 mobile/tool/local_device_backend.py down
python3 mobile/tool/local_device_backend.py up --browser-port 3000
```

Stop any previous Vite process and start it with the matching target. Open `http://127.0.0.1:3000` to use the allowed origin:

```sh
cd frontend
VITE_API_PROXY_TARGET=http://127.0.0.1:18001 npm run dev -- --host 127.0.0.1 --strictPort
```

Use the seeded rider or owner account details in your local `mobile/build/local-device-backend/state.json`. Treat this file as private. Email verification uses a local sink and route calculations use fixtures. Test reports are written under `mobile/build/qa/`. When finished, stop Vite with Ctrl-C and remove the disposable backend and its test data:

```sh
python3 mobile/tool/local_device_backend.py down
```

## Run the Compose development stack

For work on the Compose services or their Nginx routing, use Docker Compose from the repository root. On a fresh checkout, create a local environment file. Preserve an existing file if present.

```sh
test -f .env || cp .env.example .env
```

Compose provisions session signing keys in private and public volumes. Set strong service database passwords and a separate `INTERNAL_API_TOKEN` for private garage lookups. See [session key storage](session-keys.md). Generate each secret separately, for example with `openssl rand -hex 32`. Configure the providers required by the journey you plan to test. The Compose file references GraphHopper for routing and expects that dependency to be reachable.

```sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

Open the container-built frontend at `http://localhost:3001`. The gateway listens at `http://localhost:8001`. Inspect the affected service when a journey fails, for example with `docker compose logs --tail=80 chat-service`. Stop this stack with `docker compose down` to preserve its named volumes.

## Run the media service on the host

The media container includes ImageMagick 7. For native tests on Ubuntu 24.04, install `imagemagick` and `libimage-exiftool-perl`. Its ImageMagick 6 converter uses `exiftool` to read PNG and WebP orientation before removing private metadata. From `services/media-service`, run `GOWORK=off go test -race -tags=nomsgpack ./...`.

## Troubleshoot a first run

| Symptom | What to check |
| --- | --- |
| The page loads but sign-in or rides fail | Compare the Vite proxy target with the running gateway. The disposable backend uses 18001 and Compose uses 8001. Restart Vite after changing its environment. |
| Port 3000 is occupied | Stop the earlier dev server or select a different port and check the backend's allowed origins. Docker serves its own frontend on 3001. |
| A phone cannot reach the API | The phone has its own loopback address. Follow the [mobile connection instructions](../mobile/README.md) or use the [Android device QA lane](../mobile/QA.md) for the USB-forwarded test gateway. |
| A browser integration check reports an existing QA backend | Finish the current session and use the launcher's `down` command before starting the next isolated run. |
| A full stack exceeds laptop resources | Begin with the single frontend test above. The [bounded Linux checks](../mobile/QA.md#lightweight-local-checks-on-linux) also support one test at a time. |

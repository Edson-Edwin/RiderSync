# RiderSync: full hosting walkthrough

This guide deploys the existing Vercel frontend with the following backend:

| Component | Provider | Resource |
| --- | --- | --- |
| Authentication and email delivery | Render | `ridersync-auth` |
| Rides and hosted road routing | Render | `ridersync-rides` |
| Rentals | Render | `ridersync-rentals` |
| Events | Render | `ridersync-events` |
| Persistent chat | Render | `ridersync-chat` |
| WebSocket/SSE realtime | Render | `ridersync-realtime` |
| GPS HTTP endpoints | Zoho Catalyst AppSail | `ridersync-gps` |
| PostgreSQL with PostGIS | Aiven | One database, five application schemas |
| Valkey | Aiven | Shared cache and temporary location state |
| Kafka | Aiven | Five business-event topics |
| Frontend | Vercel | Your existing project |

**Start with the demo configuration.** The paid configuration is prepared for later;
see step 8 for the current GPS deployment status. Your Catalyst student credit
does not pay Render or Aiven bills.

Instructions were checked against the repository and provider documentation on
2026-10-15. Dashboard labels and plan availability can change. Use the actual
credentials, hostnames, ports and domains shown in your accounts.

## Before you begin: two deployment gates

1. **Deploy the hosting changes from GitHub `main`.** The hybrid hosting work
   has been merged into `main`. Confirm that `render.hybrid.yaml`,
   `deploy/aiven/bootstrap.sql` and the current service code are visible on that
   branch in GitHub. Render reads pushed commits, not local edits.
2. **Verify Kafka authentication after deploying events.** The events service
   pins `confluent-kafka-go/v2 v2.6.1`, bundling librdkafka 2.6.1, which meets
   Aiven's Kafka 4 SCRAM minimum. The regression test checks the linked library,
   because upgrading a system package does not change this static build.
   Rebuild the image and verify a real SASL/SCRAM publish with your service
   credentials before considering event delivery operational.

The compatibility requirement comes from
[Aiven's SASL documentation](https://aiven.io/docs/products/kafka/howto/kafka-sasl-auth).
An older broker is not a long-term substitute for maintaining the client.

## 1. Choose the deployment mode and region

For your initial demo, use **`render.hybrid.yaml`**. It creates six free Render
web services. Keep **`render.hybrid.production.yaml`** for a later, explicitly
approved paid rollout. Do not create both Blueprints: they describe the same
service names. The older `render.yaml` and `render.production.yaml` describe a
different topology.

Free Render services sleep after 15 minutes without inbound traffic. The workspace
shares 750 free running hours per month. Six services running all day would need
about 4,320 hours in a 30-day month, so free hosting is suitable for intermittent
demos, not continuous delivery. Outbound bandwidth and build usage also have
limits; monitor the billing page. [Render free-service limits](https://render.com/docs/free).

The templates currently select `frankfurt`. Before first deployment, choose an
available Render region near the Aiven region and your Catalyst data center.
If changing it, update all six entries in both hybrid YAML files, then commit and
push. Account/data-center choices may restrict which regions are available.

Create or sign in to:

- GitHub, with the RiderSync repository and `main` branch.
- Render, with permission to connect that repository.
- Aiven, with PostgreSQL, Valkey and Kafka free plans available.
- Zoho Catalyst, with AppSail enabled and student-credit eligibility confirmed.
- GitHub Actions enabled. Node.js/npm locally is needed to generate the Catalyst CLI token; GitHub builds the GPS image. No Docker Hub account is required.
- Brevo, for transactional email.
- OpenRouteService/HeiGIT, for road routing.
- Vercel, with access to your existing frontend project.

Keep one stable frontend origin, such as `https://YOUR_PROJECT.vercel.app`.
If using a custom domain, use the domain visitors actually open.

**Checkpoint:** Know your frontend origin, chosen regions and selected free plans.
Do not accidentally select a temporary paid trial when you want the permanent
free tier. Check the Catalyst credit expiry and usage controls in your account.

## 2. Prepare your local worksheet

Run from the repository root:

~~~sh
cd /home/edson/Edson/ridersync
git branch --show-current
git status --short
~~~

The branch should be `main`. Review and push the intended application
changes before proceeding; never include real secrets in the commit.

Optionally create a private worksheet, only if it does not already exist:

~~~sh
cp -n .env.hybrid.example .env.hybrid
~~~

`.env.hybrid` is ignored by Git. It is a reference sheet, **not automatically
loaded by Render, Java, Go or Catalyst**. Enter the values in the appropriate
provider dashboards. Do not replace your local development `.env` with cloud
settings.

Useful repository files:

| File | Purpose |
| --- | --- |
| [render.hybrid.yaml](../render.hybrid.yaml) | Six free Render services |
| [render.hybrid.production.yaml](../render.hybrid.production.yaml) | Six paid always-on services |
| [.env.hybrid.example](../.env.hybrid.example) | Backend configuration worksheet |
| [deploy/catalyst/.env.example](../deploy/catalyst/.env.example) | GPS AppSail variables |
| [frontend/.env.example](../frontend/.env.example) | Public frontend API origins |
| [deploy/aiven/bootstrap.sql](../deploy/aiven/bootstrap.sql) | PostgreSQL extensions |
| [deploy/aiven/topics.json](../deploy/aiven/topics.json) | Exact Kafka topic inventory |

**Checkpoint:** The remote branch contains the deployment files, and credentials
are stored privately. A `.env.example` file should contain placeholders only.

## 3. Create Aiven PostgreSQL and enable PostGIS

### 3.1 Create the database service

1. Open the [Aiven console](https://console.aiven.io/), select/create your project,
   and create a PostgreSQL service.
2. Select the free plan if available and a nearby region. A suggested name is
   `ridersync-postgres`.
3. Wait until the service is running.
4. Open its connection information. Record the **host**, **port**, **database**,
   **username** and **password**. Examples below use `defaultdb` and `avnadmin`;
   replace them if Aiven shows different values.
5. Download the PostgreSQL CA certificate. Save it locally as
   `secrets/postgres-ca.pem` inside this repository. Create `secrets` first.
   The directory is ignored by Git.

Use the public TLS endpoint because Render and Catalyst are separate providers.
If you configure network allowlists, they must permit the actual clients that
connect; localhost and Docker service names cannot work across providers.

The free PostgreSQL plan currently has a 20-connection limit, limited storage and
no SLA. The demo blueprint uses one instance per application service.
[Aiven PostgreSQL free tier](https://aiven.io/docs/products/postgresql/concepts/pg-free-tier).

### 3.2 Initialize a new empty database

Install the PostgreSQL client (`psql`) locally if it is not installed. From the
repository root, replace the uppercase placeholders below:

~~~sh
psql "host=YOUR_PG_HOST port=YOUR_PG_PORT dbname=defaultdb user=avnadmin sslmode=verify-full sslrootcert=secrets/postgres-ca.pem"   -W -v ON_ERROR_STOP=1 -f deploy/aiven/bootstrap.sql
~~~

Enter the database password at the prompt. The script enables `postgis`,
`btree_gist`, `pg_trgm` and `uuid-ossp`. It does not create demo users.

**Run this bootstrap procedure against a new empty database.** For an existing
database, take a backup, test restoration and review migrations before changing it.
Do not import `DB/init-db.sql` from the local Docker setup.

Verify the extensions:

~~~sh
psql "host=YOUR_PG_HOST port=YOUR_PG_PORT dbname=defaultdb user=avnadmin sslmode=verify-full sslrootcert=secrets/postgres-ca.pem"   -W -c "SELECT extname, extversion FROM pg_extension WHERE extname IN ('postgis', 'btree_gist', 'pg_trgm', 'uuid-ossp');"
~~~

Expect four rows. Aiven supports installing allowed extensions through SQL.
[Managing PostgreSQL extensions](https://aiven.io/docs/products/postgresql/howto/manage-extensions).

### 3.3 Prepare the two database connection formats

Java services use this URL and separate credentials:

~~~dotenv
SPRING_DATASOURCE_URL=jdbc:postgresql://YOUR_PG_HOST:YOUR_PG_PORT/defaultdb?sslmode=verify-full&sslrootcert=/etc/secrets/postgres-ca.pem
SPRING_DATASOURCE_USERNAME=avnadmin
SPRING_DATASOURCE_PASSWORD=YOUR_RAW_PASSWORD
~~~

Events and chat use a Go connection URI:

~~~dotenv
DB_URL=postgres://avnadmin:URL_ENCODED_PASSWORD@YOUR_PG_HOST:YOUR_PG_PORT/defaultdb?sslmode=verify-full&sslrootcert=/etc/secrets/postgres-ca.pem
~~~

Only the username/password embedded inside a URI need percent-encoding. For
example, `@` becomes `%40` and `#` becomes `%23`. Do not encode the whole URL.
For a password with special characters, generate the encoded value locally:

~~~sh
python3 -c 'from getpass import getpass; from urllib.parse import quote; print(quote(getpass("Password to URL-encode: "), safe=""))'
~~~

The output is still a secret. Put it into the URI privately. Keep the unencoded
password in `SPRING_DATASOURCE_PASSWORD`.

The five applications share one database but create separate schemas:
`auth_schema`, `rides_schema`, `rental_schema`, `events_schema` and `chat_schema`.
Their migrations run at startup.

**Checkpoint:** The extension query succeeds with TLS verification enabled, and
both connection formats point to the same database.

## 4. Create Aiven Valkey

1. Create a Valkey service on the free plan, for example `ridersync-valkey`.
2. Wait for it to become available.
3. Copy its TLS hostname, port, username and password from connection information.
4. Fill these values in your worksheet:

~~~dotenv
REDIS_HOST=YOUR_VALKEY_HOST
REDIS_PORT=YOUR_VALKEY_PORT
REDIS_USERNAME=default
REDIS_PASSWORD=YOUR_RAW_VALKEY_PASSWORD
REDIS_SSL=true
REDIS_URL=rediss://default:URL_ENCODED_PASSWORD@YOUR_VALKEY_HOST:YOUR_VALKEY_PORT/0
~~~

Use Aiven's actual port, not an assumed `6379`. Use `rediss://` for the URL.
The same Valkey service must be used by Render realtime and Catalyst GPS.

The Blueprint currently fixes `REDIS_USERNAME=default` in auth, rides and rentals.
If Aiven provides a different username, update those three values in **both**
hybrid YAML files and push the change. Update the username in `REDIS_URL` too.
A dashboard-only override can be overwritten by the next Blueprint sync.

Valkey stores temporary live state. It is not the persistent chat database.
Its free tier can be powered off after inactivity and does not include an SLA.
[Aiven Valkey free tier](https://aiven.io/docs/products/valkey/concepts/valkey-free-tier).

**Checkpoint:** Both the split Java credentials and the Go `rediss://` URL refer
to this same live Valkey instance.

## 5. Create Aiven Kafka and the five topics

1. Create a free Kafka service, for example `ridersync-kafka`.
2. Record its Kafka version and resolve the client compatibility gate at the
   beginning of this guide if it runs Kafka 4.x.
3. In connection information, select SASL authentication. If unavailable, enable
   `kafka_authentication_methods.sasl` in **Service settings → Advanced
   configuration**.
4. Record the SASL endpoint, service username/password and CA certificate.
   Certificate-authentication and SASL endpoints can have different ports.
5. Use these settings:

~~~dotenv
KAFKA_BOOTSTRAP_SERVERS=YOUR_KAFKA_HOST:YOUR_SASL_PORT
KAFKA_SECURITY_PROTOCOL=SASL_SSL
KAFKA_SASL_MECHANISM=SCRAM-SHA-256
KAFKA_USERNAME=YOUR_KAFKA_USER
KAFKA_PASSWORD=YOUR_KAFKA_PASSWORD
KAFKA_CA_PEM=PASTE_THE_FULL_CA_PEM_IN_RENDER
~~~

In Render, paste the PEM value with actual line breaks, including its
`BEGIN CERTIFICATE` and `END CERTIFICATE` lines. Do not paste a filename or
literal `\n` characters into `KAFKA_CA_PEM`.

In the Kafka Topics section, create exactly these topics with two partitions each:

| Topic | Producer |
| --- | --- |
| `user.created` | Auth |
| `ride.events` | Rides |
| `rental.listing.events` | Rentals |
| `rental.booking.events` | Rentals |
| `events.integration` | Events |

Use the replication setting supported by the selected plan. Do not import all
topics from your local Docker stack. This topology does not need Kafka topics for
GPS telemetry or email. Remove sample topics only if they contain no data you need.

Check that the chosen Kafka user has permissions to publish to these topics.
If introducing consumers, grant their topic/group permissions as well. Do not
disable authentication to solve authorization failures.

The free tier permits five topics with two partitions each and has fixed retention
and throughput limits. It can power off after inactivity.
[Aiven Kafka free tier](https://aiven.io/docs/products/kafka/free-tier/kafka-free-tier).

**Checkpoint:** All five topics exist, SASL connection details are recorded, and
the events client is compatible with the broker version. Readiness endpoints
alone will not prove that events reach Kafka.

## 6. Set up email and road routing

### Brevo

1. In Brevo, add the sender address you want RiderSync to use.
2. Complete sender verification and any required domain/transactional-sending
   activation steps shown by Brevo.
3. Create an API key for transactional email.
4. Set `BREVO_API_KEY` to that API key and `EMAIL_FROM` to the verified email
   address, such as `noreply@yourdomain.example`. Use the address alone.
5. Keep `EMAIL_DELIVERY_MODE=direct`, already set by the Blueprint.

The auth service queues email in its database and delivers through Brevo HTTPS.
It does not need a separate notification worker for OTP/password-reset delivery.
When auth sleeps on a free plan, background retries pause until it wakes.
A successful API response is not proof that the recipient received the email.

Official instructions: [create a sender](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email)
and [create an API key](https://help.brevo.com/hc/en-us/articles/209467485-Create-and-manage-your-API-keys).

### OpenRouteService

Create an account through the [HeiGIT API portal](https://api.heigit.org/) and obtain
an OpenRouteService API key. Put it in `ROUTING_API_KEY` for rides. Check your
account's request limits before testing heavily.

You do not need to host GraphHopper for this configuration. The Render rides
profile already selects hosted road routing.

**Checkpoint:** Your sender is verified, transactional sending is enabled, and you
have a routing API key.

## 7. Create the six Render services from one Blueprint

1. Open Render and choose **New → Blueprint**.
2. Connect your RiderSync GitHub repository.
3. Select branch **`main`**.
4. Set **Blueprint Path** to **`render.hybrid.yaml`**.
5. Give the Blueprint a recognizable name, such as `ridersync-hybrid-demo`.
6. Review the preview. Expect exactly six web services, all on the free plan.
   No Render database, GPS service, GraphHopper or Nginx gateway is required.
7. Fill the prompted values using the table below.
8. Select **Deploy Blueprint** after checking the displayed plans.

Both the Blueprint's linked branch and each service's source branch must be
`main`. The hybrid YAML files already set `branch: main` for all six services.
Use the custom path `render.hybrid.yaml`; leaving the default `render.yaml`
selects the older deployment configuration. If you already created this Blueprint,
update its linked branch/path and sync the existing Blueprint instead of creating
a duplicate.

[Render Blueprint setup](https://render.com/docs/infrastructure-as-code).

### Values you supply

| Render service | Variable | Value/source |
| --- | --- | --- |
| Auth | `CORS_ORIGINS` | Your exact Vercel HTTPS origin |
| Auth | `SPRING_DATASOURCE_URL` | JDBC URL from step 3 |
| Auth | `SPRING_DATASOURCE_USERNAME` | PostgreSQL username |
| Auth | `SPRING_DATASOURCE_PASSWORD` | Raw PostgreSQL password |
| Auth | `REDIS_HOST` | Valkey hostname |
| Auth | `REDIS_PORT` | Valkey TLS port |
| Auth | `REDIS_PASSWORD` | Raw Valkey password |
| Auth | `KAFKA_BOOTSTRAP_SERVERS` | Kafka SASL host:port |
| Auth | `KAFKA_USERNAME` | Kafka service username |
| Auth | `KAFKA_PASSWORD` | Kafka password |
| Auth | `KAFKA_CA_PEM` | Full Kafka CA certificate, with real line breaks |
| Auth | `BREVO_API_KEY` | Brevo API key |
| Auth | `EMAIL_FROM` | Verified sender address |
| Rides | `ROUTING_API_KEY` | OpenRouteService API key |
| Events | `DB_URL` | PostgreSQL URI from step 3 |
| Events | `REDIS_URL` | Valkey TLS URI from step 4 |

Enter values in the UI without surrounding shell quotes.

For CORS, use `https://YOUR_PROJECT.vercel.app`, without a trailing slash, path or
wildcard. For two approved origins, use a comma-separated list. A changing Vercel
preview URL must be explicitly allowed if you want to test from that URL.

The Blueprint generates `JWT_SECRET` and `INTERNAL_API_TOKEN` on auth, shares the
appropriate values across services, and sets service-to-service URLs. Preserve
these generated values across updates. Do not independently generate a different
JWT secret for each service.

### Attach the database CA to five services

The Blueprint does not attach your PostgreSQL CA automatically. The initial
deploy may fail while the file is missing.

For each of **auth, rides, rentals, events and chat**:

1. Open the service in Render.
2. Open **Environment → Secret Files → Add Secret File**.
3. Use filename **`postgres-ca.pem`**.
4. Paste the downloaded PostgreSQL CA contents.
5. Save and deploy.

The file is mounted at **`/etc/secrets/postgres-ca.pem`**, which is the exact path
in both database URL formats. The CA file on auth is not automatically mounted
on the other services. Realtime does not need this file.
[Render secret-file setup](https://render.com/docs/configure-environment-variables).

After attaching all five files, check auth first, then rides/rentals/events, then
chat/realtime. Retry a failed deployment after correcting configuration. Avoid
simultaneously forcing repeated deployments against the small database.

### If only auth, rides, rentals and events exist

The repository already includes chat and realtime in `render.hybrid.yaml`, but
having that file in GitHub does not create services by itself. If these services
belong to an existing Blueprint, first review its sync preview for the two missing
services. If the four services were created manually, create only the two missing
web services using the settings below.

In Render, select **New → Web Service**, connect `Edson-Edwin/RiderSync`, and use:

| Setting | Chat | Realtime |
| --- | --- | --- |
| Name | `ridersync-chat` | `ridersync-realtime` |
| Branch | `main` | `main` |
| Runtime | Docker | Docker |
| Region | Frankfurt | Frankfurt |
| Instance type | Free | Free |
| Root Directory | Leave blank | Leave blank |
| Docker Build Context Directory | `.` | `.` |
| Dockerfile Path | `./services/chat-service/Dockerfile` | `./services/websocket-service/Dockerfile` |
| Docker Command | Leave blank | Leave blank |
| Health Check Path | `/health/ready` | `/health/ready` |

Both Dockerfiles copy the shared `services/platform` package, so do not set the
Root Directory to an individual service directory.

Add these environment variables to **both** new services:

| Variable | Value |
| --- | --- |
| `APP_ENV` | `production` |
| `GOMEMLIMIT` | `256MiB` |
| `GOGC` | `60` |
| `JWT_SECRET` | Exact existing value from Render auth |
| `CORS_ORIGINS` | Same exact Vercel HTTPS origin(s) as auth |
| `RIDE_SERVICE_URL` | Actual rides HTTPS origin, currently `https://ridersync-rides.onrender.com` |

For **chat**, also add `DB_URL`: the same Aiven PostgreSQL URI as events, with
`sslmode=verify-full&sslrootcert=/etc/secrets/postgres-ca.pem`. Attach the
`postgres-ca.pem` secret file to chat as described above. Chat creates and uses
`chat_schema`; do not copy the events-only `DB_SCHEMA` setting. The database user
needs permission to create that schema and its tables.

For **realtime**, also add `REDIS_URL`: the same `rediss://` Aiven Valkey URI used
by GPS, and set `TELEMETRY_MODE=redis`. This mode does not require Kafka settings.
Realtime does not require a PostgreSQL URL or PostgreSQL CA file.

Create/deploy each service, then verify that its `/health/ready` returns HTTP 200.
Set auto-deploy to **After CI Checks Pass** for `main` when available. Copy the
actual public URLs from Render; do not assume the names above are the URLs.

Finally, add `VITE_CHAT_API_URL` and `VITE_REALTIME_API_URL` to Vercel Production,
using those HTTPS origins, and redeploy the frontend as described in step 10.
Adding these variables alone does not create the backend services.

### Verify the six public URLs

Copy each service's public HTTPS URL from Render; names may have a suffix, so do
not assume the examples below match your account.

| Service | Health path | Store its public origin for |
| --- | --- | --- |
| Auth | `/health` | Vercel |
| Rides | `/health` | Vercel and Catalyst |
| Rentals | `/health` | Vercel |
| Events | `/health/ready` | Vercel |
| Chat | `/health/ready` | Vercel |
| Realtime | `/health/ready` | Vercel |

Example:

~~~sh
curl --fail-with-body --max-time 240 https://YOUR_AUTH_SERVICE.onrender.com/health
curl --fail-with-body --max-time 240 https://YOUR_EVENTS_SERVICE.onrender.com/health/ready
~~~

Wait for a successful deployment and application response, not just Render's
temporary startup HTML page. Inspect logs for migrations, TLS failures, broker
errors and memory restarts. A green health check does not verify every dependency.

The templates use `autoDeployTrigger: checksPass` for code deploys. Blueprint
configuration auto-sync is a separate setting. For controlled configuration
changes, set the Blueprint's **Auto Sync** to **No** and manually sync reviewed
changes after CI passes.

**Checkpoint:** All six deployments are healthy, their actual URLs are recorded,
and the database has five application schemas.

## 8. Connect GitHub main to Catalyst GPS deployment

**RiderSync CI** runs its **Deploy GPS** job after the **CI Ready** gate passes.
Both jobs are in `.github/workflows/ci.yml`. It builds the committed `main` revision as a
Linux AMD64 container, and uploads a Docker archive directly to AppSail. GitHub
Actions runs Docker for you; no Docker Hub account or application-image registry
is required. The archive mechanism is supported by the
[Catalyst CLI](https://docs.catalyst.zoho.com/en/serverless/help/appsail/custom-runtimes/deploy-from-cli/).

This is GitHub Actions CI/CD. You do not need to connect Catalyst Pipelines or
select GitHub as a container registry. Keep the existing Go Dockerfile; do not
select a managed Node.js or Python runtime for Go source.

### Current account setup (15 October 2026)

The GitHub environment `catalyst-development`, its `main` branch restriction,
Catalyst token secret and repository variables have been configured. Automatic
GPS deployment is enabled. The AppSail service is `ridersync-gps` in
Project-Rainfall, with Development origin:

`https://ridersync-gps-50046874687.development.catalystappsail.in`

**Startup remains unresolved:** the
[GitHub deployment run](https://github.com/Edson-Edwin/RiderSync/actions/runs/38760468189)
passed its tests and uploaded the container, but failed live health verification.
Catalyst returned HTTP 503 with “Execution failed. Please check the startup command
or port.” Its console reported no running instances and no indexed application
logs at the time of investigation. Do not connect the frontend to this URL until
both health endpoints pass.

Verified remote configuration: 512 MB, port 9000, startup command `/service`,
Catalyst Authentication disabled in favor of RiderSync JWT checks, and all nine
runtime variables from step 9.3. The same standard container and private runtime
settings passed local `/health` and `/health/ready` checks (200), and rejected an
unauthenticated GPS request (401). The cloud failure's root cause is not yet
confirmed. Review newly indexed Catalyst application/startup logs or obtain
provider diagnostics for service ID `86563000000020001`; include timestamps and
the error, never JWT or Valkey credentials. Once resolved, rerun **RiderSync CI**
from `main` and require a green deployment before using the endpoint.

Production promotion has not been performed. Existing setup should be reused;
steps below also explain how to reproduce it for a new account/project.

### 8.1 Push the workflow to main

Ensure the following files are committed and pushed to your GitHub `main` branch:

- `.github/workflows/ci.yml`, `.github/ci-paths.yaml`
- `scripts/ci/` and `docker-bake.ci.hcl`
- `deploy/catalyst/ci/` (including the dependency lockfile)
- `services/gps-service/` and `services/platform/`

Open **GitHub → RiderSync → Actions → RiderSync CI**. Pull requests and pushes
run the selected service tests and integration suites. The **CI Ready** gate must
pass before the **Deploy GPS** job runs, and deployment is restricted to
`main`. GPS/platform tests run once in the main pipeline, not in a second workflow.

### 8.2 Create the GitHub deployment environment

In **GitHub → repository Settings → Environments**, create
**`catalyst-development`**. Limit its deployment branches to **`main`** where your
GitHub plan supports environment protection. Do not enter runtime database or JWT
credentials in the workflow file.

In **Settings → Secrets and variables → Actions → Variables**, add these
**repository variables** (especially the enable switch, which is evaluated before
the deployment environment is entered):

| Name | Value |
| --- | --- |
| `CATALYST_GPS_ENABLED` | Start with `false`; change to `true` after the token and project settings below are ready |
| `CATALYST_PROJECT_ID` | Project ID from Catalyst project settings |
| `CATALYST_ORG_ID` | Organization ID from Catalyst settings/CLI project association |
| `CATALYST_DC` | `in` for your `console.catalyst.zoho.in` account |
| `CATALYST_GPS_URL` | Generated GPS HTTPS origin, without a path; fill this after the first upload |

The console previously opened for this setup was **Project-Rainfall**, project ID
`86563000000013024`, organization ID `60091907359`. Confirm this is the intended
project before copying those IDs. Creating GPS there does not rename the project.

### 8.3 Generate a Catalyst deployment token

On your own computer, from the repository root:

~~~sh
npm ci --prefix deploy/catalyst/ci
./deploy/catalyst/ci/node_modules/.bin/catalyst login --dc in
./deploy/catalyst/ci/node_modules/.bin/catalyst token:generate --dc in
~~~

Complete Zoho sign-in and review the official CLI consent screen. Copy the
resulting token directly into **GitHub → Settings → Environments →
catalyst-development → Environment secrets**, named **`CATALYST_TOKEN`**.
Do not paste it into chat, commit it, or use it as a normal repository variable.
Use an account with access to the selected Catalyst project. Revoke and replace
this token if exposed; update the GitHub secret after rotation.

The token stays in the `catalyst-development` environment and is referenced only
by deployment settings validation and the upload step. It is not passed through
a reusable-workflow secret boundary.
GPS runtime secrets stay in AppSail; tests and image builds receive no token.
The workflow pins CLI version `1.28.0` and its dependencies through the lockfile.

## 9. Deploy GPS from GitHub Actions

### 9.1 First upload from main

1. Set repository variable `CATALYST_GPS_ENABLED` to `true`.
2. Open **Actions → RiderSync CI → Run workflow**.
3. Select branch **`main`** and run it.
4. Wait for **CI Ready**, then **Deploy GPS** and its **Upload GPS to Catalyst Development** step.
5. Open **Catalyst → your project → Serverless → AppSail → ridersync-gps**.
6. Copy its generated HTTPS origin into GitHub variable `CATALYST_GPS_URL`.
7. Complete the runtime configuration in step 9.3, then rerun the workflow.

For initial provisioning, the first run can upload the service but fail its final
verification because its URL or runtime variables have not yet been configured.
Treat that as incomplete setup. If the upload itself fails, inspect that step's
error before continuing. A green deployment requires both `/health` and
`/health/ready` to return the expected JSON, with no login redirect.

### 9.2 How subsequent deployments work

Push GPS, shared platform, Catalyst deployment files, or relevant build changes to
`main`. The workflow tests, builds, uploads and verifies automatically. Documentation
only changes do not deploy GPS. Use **Run workflow → main** to redeploy after
changing AppSail environment variables or to retry a failed deployment.

Deployments are serialized; an older queued revision is skipped if `main` has
advanced before upload. Pull requests cannot access deployment credentials.
The workflow does not upload `.env` files or distribute runtime secrets.

CLI uploads update **Catalyst Development** only; they do not promote the project
to Production. See step 9.4 for the separate, optional production operation.
[CLI deployment environments](https://docs.catalyst.zoho.com/en/cli/v1/deploy-resources/introduction/).

**CLI compatibility detail:** version 1.28.0 defaults standalone custom-image
uploads to 2048 MB, while its configured-target path hardcodes Catalyst
Authentication on. `deploy/catalyst/ci/cli.cjs` is a small, version-checked adapter
that sets 512 MB for `ridersync-gps` and disables Catalyst Authentication so
requests reach RiderSync JWT validation. Tests exercise the installed CLI's target builder. Review this
adapter and verify settings after any CLI upgrade; it depends on CLI internals.

### 9.3 Configure GPS in the console

Open **Catalyst → your project → Serverless → AppSail → ridersync-gps →
Configurations**. Set memory to **512 MB**, listening port to **9000**, and retain
the image entrypoint (or use `/service` if a startup override is required).

The workflow disables **Catalyst Authentication** for this GPS AppSail service: RiderSync uses
its own JWT validation and ride-membership authorization. Keeping platform login
enabled would intercept requests from Vercel. Leave the application JWT checks
enabled, and verify an unauthenticated GPS request is rejected.

On a first upload, the process may fail until the required environment variables
below are saved. Add them to **Development**, the environment receiving the CLI
upload, apply the changes, and restart/redeploy GPS. Do not publish its URL to
Vercel until the health checks pass.

| Variable | Value |
| --- | --- |
| `APP_ENV` | `production` |
| `TELEMETRY_MODE` | `redis` |
| `PORT` | `9000` |
| `JWT_SECRET` | Copy the **same generated value** from Render auth |
| `CORS_ORIGINS` | Same exact frontend origin as Render |
| `RIDE_SERVICE_URL` | Actual Render rides HTTPS origin |
| `REDIS_URL` | Same Aiven TLS URI used by Render realtime |
| `GOMEMLIMIT` | `256MiB` |
| `GOGC` | `60` |

Keep these values in AppSail environment settings; do not bake them into the
Docker image or put them in the TAR archive. Catalyst's Development/Production
selection is separate from the application variable `APP_ENV`. Check the variables
in the environment whose URL you will use; do not assume they are copied between
environments.

This service honors `X_ZOHO_CATALYST_LISTEN_PORT` when Catalyst injects it. The
configured listener and application port must agree.
[AppSail configuration](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-configurations/).

Copy the generated public AppSail HTTPS origin and test:

~~~sh
curl --fail-with-body --max-time 60 https://YOUR_APPSAIL_HOST/health
curl --fail-with-body --max-time 60 https://YOUR_APPSAIL_HOST/health/ready
~~~

AppSail handles short GPS HTTP requests. Keep WebSocket/SSE on Render: AppSail's
documented request deadline is 30 seconds, and this GPS service uses a 25-second
application timeout.
[AppSail execution behavior](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-basics/).

GPS needs **no PostgreSQL or Kafka credentials**. It reads shared Valkey state;
authenticated requests also depend on the rides service for authorization.

### 9.4 Promote the tested service to Production

Setting `APP_ENV=production` enables the application's hosted configuration checks;
it does not promote the Catalyst project.

When you are ready to enable Catalyst Production:

1. Verify the Development deployment with the health checks above and an
   authenticated GPS request.
2. In the Catalyst console, open **Deploy to Production**, or **Settings →
   Project Settings → Environments**. Review the resources being deployed.
3. Review billing and your student credit balance before confirming. Catalyst's
   documented first production deployment requires a payment method and includes
   all project resources and data; do not assume the student credit changes those
   requirements. Stop here if you are not ready to enable production billing.
4. Complete the console deployment, then check all nine GPS variables in the
   **Production** environment. Correct any missing values and apply/restart as
   needed. Do not assume Development secrets were copied.
5. Copy the **Production AppSail HTTPS origin**, repeat the health and authenticated
   request checks against it, and use that origin for `VITE_GPS_API_URL` in step 10.

[Catalyst initial production deployment](https://docs.catalyst.zoho.com/en/deployment-and-billing/environments/initial-deployment/).

**Checkpoint:** GPS readiness and authenticated requests succeed in the chosen
environment. For the production frontend, use the verified Production GPS origin.

## 10. Connect the existing Vercel frontend

Open your Vercel project, then **Settings → Environment Variables**. Add the
following in the environment you will deploy, normally Production:

| Variable | Value |
| --- | --- |
| `VITE_AUTH_API_URL` | Actual Render auth HTTPS origin |
| `VITE_RIDE_API_URL` | Actual Render rides HTTPS origin |
| `VITE_RENTAL_API_URL` | Actual Render rentals HTTPS origin |
| `VITE_EVENT_API_URL` | Actual Render events HTTPS origin |
| `VITE_CHAT_API_URL` | Actual Render chat HTTPS origin |
| `VITE_REALTIME_API_URL` | Actual Render realtime HTTPS origin |
| `VITE_GPS_API_URL` | Actual Catalyst GPS HTTPS origin |

Use origins such as `https://ridersync-auth-EXAMPLE.onrender.com`, without endpoint
paths. The frontend constructs the API paths. Leave `VITE_API_URL` unset/empty for
this direct-service setup. `VITE_WS_URL` is unused.

All `VITE_` values are included in browser code. **Never put JWT signing secrets,
database URLs, Kafka passwords or Brevo keys in these variables.**

Redeploy the frontend after saving. The frontend deployment must include the
updated per-service routing code from this branch. If your Vercel Production
branch is different, merge the reviewed changes into it or intentionally configure
the appropriate branch before rebuilding.

If checking build settings, this frontend uses Vite: repository root directory
`frontend`, build command `npm run build` and output directory `dist`. Preserve
other working project settings.

Open the deployed site and its browser Network tab. Confirm requests go to the
expected Render/Catalyst hosts. If requests still go to old URLs, verify variable
scope and the source commit, then create a new deployment.
[Vercel environment variables](https://vercel.com/docs/environment-variables).

No Nginx gateway is needed for these web routes. Mobile clients expecting one API
origin need their own service routing or a separately deployed gateway.

**Checkpoint:** The current Vercel build sends each API request to the right host,
and CORS allows the actual domain you are visiting.

## 11. Run the acceptance checks in order

Use two test accounts you control and real email addresses. Keep browser Network
and provider logs available without sharing passwords or bearer tokens.

| Test | Steps | Pass condition |
| --- | --- | --- |
| Registration | Register, receive OTP, verify, sign in | Real email arrives; authenticated requests succeed |
| Session | Refresh/reopen the page, then sign out | Session behaves correctly; logout clears client credentials |
| Password reset | Request reset, complete it, sign in with new password | Real email arrives and the new password works |
| Rides | Create a ride with valid route points, view it, join with second account and approve membership where required | Route is returned; both authorized users see expected data |
| Privacy | Try the private ride/chat/tracking from a non-member | Access is denied |
| Rentals | Create a listing, book dates, attempt an overlapping booking | Data persists; conflicting booking is rejected |
| Events | Create/view an event and RSVP | Event and attendance persist after refresh |
| Chat | Send from each account, refresh both browsers | Message history persists with no duplicate sends after retries |
| GPS | Allow location access on HTTPS; share on one account and view from the other | Authorized viewer receives updated positions |
| Stop sharing | Stop, refresh, then reconnect | Old positions do not reappear as current sharing |
| Reconnect | Keep a stream open 30+ minutes; briefly disconnect network | UI recovers without exposing another ride's positions |
| Cold start | Let demo services become idle, then repeat sign-in and tracking | UI handles startup delays; retry succeeds after dependencies wake |
| Kafka | Perform business actions and inspect topic activity/outbox processing | All four producers publish; pending work drains while services are awake |

The browser tracking client uses SSE; the realtime backend also supports
WebSockets. Test the browser's actual stream rather than assuming an open socket
proves the UI works.

On free Render, a sleeping rides service can temporarily make chat/GPS membership
checks fail with `503`. Retry after rides wakes. Do not bypass authorization.

Latest GPS state expires after five minutes, and realtime display state after two
minutes. Locations are temporary live sharing, not stored route history. Chat is
persistent in PostgreSQL. Valkey loss clears live locations until new updates arrive.

The local hybrid test suite used email and routing fixtures. It did not verify
your real Brevo inbox delivery, Aiven TLS/SASL settings or provider cold starts.

**Checkpoint:** Record the deployed commit and mark each test passed before
sharing the demo with other people.

## 12. Troubleshoot by symptom

| Symptom | Check and correction |
| --- | --- |
| Render cannot find the Blueprint | Confirm the file is pushed to `main`; use `render.hybrid.yaml` as the custom path |
| Java/Go reports missing `postgres-ca.pem` | Attach the PostgreSQL CA secret file to that individual service, then redeploy |
| PostgreSQL TLS verification fails | Check database hostname and matching CA; keep `sslmode=verify-full` |
| Events migration 001 fails with `relation "spatial_ref_sys" does not exist` despite PostGIS being installed | Deploy the latest `main`. The runner provisions extensions in `public` and skips redundant unqualified extension statements in migration 001. Historical checksums stay unchanged; do not drop schemas or disable migrations to retry. |
| Database password works in Java but fails in Go | Percent-encode only URI credentials in `DB_URL`; keep Java password raw |
| Redis tries `127.0.0.1:6379` | Cloud settings were not applied; check that service's actual environment variables |
| Valkey authentication/TLS error | Use actual host/port/user/password; `REDIS_SSL=true` for Java and `rediss://` for Go |
| Kafka connects to the wrong port | Use the SASL endpoint from Aiven, not the client-certificate endpoint |
| Events fails SCRAM against Kafka 4.x | Check deployed client version, full CA PEM and SASL credentials; verify publishing |
| Kafka publish is unauthorized | Check service-user topic permissions and exact topic names |
| Kafka topic creation fails | Free plan permits five topics; check for pre-existing sample or legacy topics |
| Browser CORS error | Match exact current frontend origin, including scheme; omit trailing slash and wildcard |
| JWT works on Render but not Catalyst | Copy auth's actual signing secret to the correct AppSail environment |
| GPS readiness fails | Check Valkey TLS connectivity and environment values |
| GPS/chat `503` despite healthy storage | Rides may be sleeping or unavailable; check its logs and membership requests |
| AppSail upload/start fails | Check CLI account/project, archive path, Linux AMD64 image, `/service` entrypoint, port 9000 and the required environment variables |
| OTP/reset email missing | Check Brevo sender verification, account activation, API key/quota, delivery logs and auth outbox; see the checks below |
| Road routing fails | Check OpenRouteService key, route coordinates and quota |
| Frontend still calls old hosts | Rebuild the correct Vercel branch/environment after changing variables |
| Many database connection errors during deploys | Stay within 20 connections; avoid multiple overlapping rollout waves or extra replicas |
| Aiven worked yesterday but now times out | Check whether the free service was powered off and manually start it |
| Free Render services are suspended | Check shared runtime, bandwidth and other usage limits |
| Images/media upload fails | This topology has no media service/object storage; deploy that feature before enabling it |

Never solve these errors by disabling JWT authorization or TLS verification.
Do not repeatedly submit a booking or other mutation when its outcome is unknown;
check whether it was created before retrying.

### OTP is queued but no email arrives

For this hybrid deployment, Render auth must have `SPRING_PROFILES_ACTIVE=render`,
`EMAIL_DELIVERY_MODE=direct`, `BREVO_API_KEY`, and `EMAIL_FROM`. The key must permit
transactional email sending, and the exact sender must be registered and verified
in Brevo. Keep these credentials on auth, never in Vercel `VITE_` variables.

Check Render auth logs for `Email provider rejected delivery`:

- **HTTP 401:** check the API key and Brevo's Authorized IPs. Use an API key,
  not an SMTP password.
- **HTTP 403:** check the key's transactional sending permissions, transactional
  account activation and any IP restrictions. Account/sender lookup permissions
  are separate from email sending permissions; a failed account lookup alone
  does not prove that sending is forbidden.
- **HTTP 400:** verify `EMAIL_FROM` and inspect Brevo's transactional logs.
- **HTTP 429:** inspect rate limits; the outbox retains the event for retry.

When Brevo reports an unrecognized IP, inspect the blocked request and authorize
the appropriate Render auth outbound address/range using the account security
controls. Do not disable IP protection globally. A developer machine's IP is
different from Render's outbound IP.

After correcting the provider settings, save/redeploy auth if its environment
changed and request a **new** OTP. OTPs expire after ten minutes. Expired email
events are marked processed without sending, so an outbox `published=true` value
alone is not proof of email delivery. The logs distinguish expired events from
provider acceptance; provider acceptance still does not prove inbox delivery.
Verify the new request in Brevo's transactional logs and the recipient's inbox
or spam folder.

References: [Brevo API keys](https://help.brevo.com/hc/en-us/articles/209467485-Create-and-manage-your-API-keys),
[authorized IPs](https://help.brevo.com/hc/en-us/articles/5740111683858-Authorize-and-block-IP-addresses-for-API-security),
and [transactional email sender requirements](https://developers.brevo.com/docs/send-a-transactional-email).

### OTP arrives but verification fails

Each registration or resend replaces the active code. Use the newest code and
avoid resending while an email is on its way. An OPTIONS request followed by a
POST in browser tools is a CORS preflight followed by the actual request, not two
OTP submissions.

The auth service now checks queued OTP emails against the active challenge before
sending, skipping expired, superseded and consumed codes. Pending registration
data (including the already-hashed password) is stored with the challenge in
PostgreSQL, so Redis session expiry no longer invalidates a newly resent code.
Five incorrect guesses lock that challenge until a new code is requested.
Registration, resend and verification use a per-email transaction lock; concurrent
verification can consume a code only once. Unverified legacy accounts cannot log
in before completing verification.

Deploy auth from `main`; Flyway applies `V7__durable_registration_challenges.sql`.
It adds pending-registration and attempt-count fields and retains only the newest
challenge where older versions created duplicate email rows. It does not delete
user accounts. Existing challenges can use their legacy Redis registration data
during rollout. If that old data already expired, start registration again once
after deployment. Rebuild Vercel from `main` for the submission guard, resend
cooldown and cleared input after a code is replaced.

### Deployment audit checkpoint — 15 October 2026

The isolated seven-service deployment test covers registration/email fixtures,
login, refresh, password reset, rides, rentals, PostGIS event discovery, persistent
chat, two SSE viewers, GPS restart recovery, membership privacy and Valkey outage
recovery. It uses test containers and fixture email/routing providers; it does
not prove cloud inbox delivery or hosted routing-provider availability.

Live auth, rides, rentals, events and realtime health endpoints responded with
HTTP 200 during the audit. The user-confirmed chat origin is
`https://ridersync-4o56.onrender.com`; use it for `VITE_CHAT_API_URL`, not the
example `ridersync-chat.onrender.com`. Its readiness requests timed out during
this audit and need Render startup logs. Catalyst GPS still returned HTTP 503.
These are unresolved deployment blockers; do not mark the full deployment ready
until both are healthy and a new real-user OTP/verification flow succeeds.

The legacy `RiderSync Backend CD` laptop workflow has been deleted and the
`ridersync-production-fed` runner removed from GitHub. There is no Fedora,
`/opt/ridersync`, rsync or self-hosted runner dependency in CI/CD. Local development
uses `docker-compose.yml` with `COMPOSE_PROJECT_NAME=ridersync-dev`; CI does not
deploy it. The obsolete local production Compose file and Nginx configuration
have been removed. Production hosting uses Vercel, Render, Zoho Catalyst and Aiven.

## 13. Move from a demo to production deliberately

A working demo is the first milestone. Before accepting real users:

1. Resolve the Kafka client compatibility issue and pass actual-provider staging
   tests, including a broker outage/recovery exercise.
2. Approve the current provider costs. The paid hybrid blueprint uses twelve
   `0.5c-512mb` instances across six services. Check the provider quote before applying it.
3. Promote the **existing** Blueprint in place. Update its managed configuration
   to the reviewed production settings, preserving names, secrets and URLs.
   Do not create a second Blueprint over the same six resources.
4. Select datastore plans with the storage, backups and availability your users
   require. Always-on Render alone does not give free Aiven databases an SLA.
5. Restore a PostgreSQL backup into a separate database and verify application
   data. A backup that has never been restored is not a verified recovery plan.
6. Configure monitoring for HTTP errors, restarts, memory, database storage and
   connections, Valkey memory/evictions, Kafka lag/storage, pending outbox age,
   email failures, routing quota and Catalyst credit balance.
7. Load-test representative rides, chat and tracking. Do not derive supported
   user counts from a health check or the small local concurrency regression.
8. Review access controls, data retention and service-specific database
   credentials. The demo Blueprint shares database credentials; production
   isolation needs a deliberate credentials/permissions change.
9. Deploy the lease-aware outbox publishers at the original replica count, then
   enable the second replica per service. Exercise stream recovery across replicas.

The paid topology budgets 28 pooled PostgreSQL connections and two dedicated
Chat listeners. Allow for twice the steady-state count during full rollout overlap,
plus migrations and operational headroom. See the [hybrid deployment guide](HYBRID_DEPLOYMENT.md).

This seven-service deployment covers the listed core APIs. Media/object storage,
AI and standalone routing/geocoding services are outside it. OTP/password-reset
email is configured, but this guide does not deploy a separate general
notification worker. Do not advertise undeployed optional features.

### Cloud-only CI/CD operation

- Chromium and frontend unit tests run on Ubuntu 24.04 in parallel with mobile
  WebKit on macOS 15. The other jobs use Ubuntu 24.04. Actions are pinned to
  reviewed release commit SHAs. Vercel and Render build from
  GitHub directly; Actions no longer builds or publishes unused GHCR images.
- `.github/ci-paths.yaml` selects service tests. Changes confined to frontend
  unit tests or their setup run the npm audit, unit suite and production build
  on Ubuntu. Frontend app and browser changes also run the two Playwright projects.
  Shared Go code selects the platform module and its consumers. Changes to the
  main workflow or its selection rules run every main CI lane. Tool-specific
  changes run the jobs that use those tools.
- Pushes compare against the last successful CI run on the same branch, so a
  skipped queued run cannot hide untested changes. With no successful baseline,
  all suites run. A change under `docs/` alone runs the selection and status
  checks. CI tooling, browser tests and Docker suites each have their own filters.
- Maven, npm, pip and Go dependencies are cached. Docker Bake caches each test
  image separately in GitHub Actions; tests still execute on every selected run.
  A cache export failure is nonfatal; build or test failures remain fatal.
- PR/branch runs cancel obsolete runs. Main runs finish without interruption to
  protect active uploads; only the latest pending main run is retained. Catalyst
  checks main again immediately before upload and skips superseded revisions.
  GPS change detection compares against its last healthy release artifact, so a
  newer frontend/docs push cannot lose a GPS deployment that was skipped. Until
  the first healthy release (or if its 90-day checkpoint expires), main pushes
  retry GPS when enabled. Failed health checks never create a release checkpoint.
- **CI Ready** fails if any selected test failed or was cancelled. Select this
  stable check if configuring branch protection; no branch-protection policy has
  been changed automatically. Failed Java and integration jobs retain diagnostics
  for three days. Every job has a timeout.
- For a full validation and GPS retry, use **Actions → RiderSync CI → Run workflow
  → main**. Production promotion and paid plans are still separate decisions.
- The Render templates contain service-specific `buildFilter` paths and
  `autoDeployTrigger: checksPass`. Existing manually created services must have
  **Settings → Build & Deploy → Auto-Deploy → After CI Checks Pass** and matching
  build filters applied in Render. All six existing services were verified on
  15 October 2026 to use this setting, and Blueprint sync `a3730e2` applied all six
  filters. Editing a YAML template alone does not update
  a service that is not linked to that Blueprint. For an existing Blueprint, review
  and sync its diff. Keep the Vercel Git integration for frontend deployments.
  `frontend/vercel.json` runs `npm test && npm run build`, so Vercel cannot publish
  a build whose frontend tests fail even if its Git build starts before Actions.

A passing CI run verifies isolated fixtures, not live inbox delivery or the
currently failing Catalyst startup. Deployment health failures stay visible; the
pipeline does not silently mark those releases successful.

### Updating and rolling back later

For an ordinary release, run CI, push the reviewed commit, let Render deploy the
changed services, and rebuild Vercel when frontend code or public variables change.
When GPS/shared code changes on `main`, **RiderSync CI** tests the changes and
runs **Deploy GPS** automatically once enabled. Validate the Development revision,
then optionally promote through the console to update Production. Re-run the
acceptance checks affected by the release. For a code rollback, revert the relevant
commit on `main` and let the same tested workflow deploy the resulting revision;
the workflow deliberately refuses deploying an old branch or superseded SHA.

For rollback, retain the previous commit/image references and store environment
settings in a secret manager. Redeploy the previous compatible version without
deleting databases. Check schema backward compatibility before rolling code back;
do not automatically reverse database migrations.

## 14. Local verification reference

For developers validating changes before deployment, the repository includes:

~~~sh
python3 scripts/ci/validate-hybrid.py
python3 tests/render/smoke.py --hybrid
python3 tests/render/realtime_smoke.py
(cd services/gps-service && GOWORK=off go test -race ./...)
(cd services/websocket-service && GOWORK=off go test -race ./...)
(cd services/ride-service && mvn test)
~~~

These require the relevant toolchains, Docker, Python with PyYAML, and Java 21.
They are local regression checks, not commands to run inside a free Render
service. The hybrid suite builds the seven images and uses isolated local
PostgreSQL/PostGIS, Redis-protocol storage, Kafka and provider fixtures.

The [technical deployment notes](HYBRID_DEPLOYMENT.md) contain the previous local
verification record and more detail about failure behavior. That record does not
establish that the current events client works with Aiven Kafka 4.x.

## Completion checklist

- [ ] Latest hosting code/configuration is committed and pushed.
- [ ] Kafka client is compatible with the actual Aiven broker and publishes successfully.
- [ ] PostgreSQL extensions are installed and all five application schemas migrate.
- [ ] Five Render services have the PostgreSQL CA secret file.
- [ ] Valkey TLS credentials are correct across Render and Catalyst.
- [ ] Exactly five business Kafka topics exist.
- [ ] Real Brevo email delivery and OpenRouteService routing succeed.
- [ ] Six Render services and Catalyst GPS pass their health checks.
- [ ] All services use the same JWT signing secret.
- [ ] Vercel has seven correct public origins and has been rebuilt.
- [ ] Two-user business, privacy, chat, tracking and cold-start checks pass.
- [ ] Usage limits and Catalyst credit balance are monitored.
- [ ] Optional undeployed features are not presented as available.

### Production performance and routing fixes — 17 October 2026

The audit found both hosting delays and application defects. The deployed Vercel
bundle had no map-service override: place searches received the SPA HTML page and
route POSTs returned 405. Map requests now default to `VITE_RIDE_API_URL`. Deploy
the updated **ride-service and frontend together**. The ride service implements
`/api/v1/routing/calculate-route`, `/api/v1/geocoding/search` and
`/api/v1/geocoding/reverse`, using the existing Render profile's OpenRouteService
provider, `ROUTING_API_URL=https://api.openrouteservice.org`, and server-only
`ROUTING_API_KEY`. Do not put the provider key in Vercel variables. An independent
live request with the locally configured key returned a valid road LineString.
This verifies that credential, not the environment currently saved on Render.

The Render rides profile defaults `GEOCODING_PROVIDER` to `openrouteservice`.
Forward autocomplete and reverse geocoding use the existing server-only
`ROUTING_API_KEY` and `ROUTING_API_URL`; their results keep the same browser/mobile
contract. If hosted geocoding fails, the configured Photon endpoint is tried
without forwarding that key. The optional `GEOCODING_API_URL` defaults to
`https://photon.komoot.io`; local profiles continue using Photon first. A local
concurrency-limit rejection does not trigger another provider request.
Search and reverse requests are bounded, cached and rate limited. Render-to-Photon
connection failures were observed in production even while direct requests from
another network succeeded; failures now log their exception class without queries
or coordinates. Provider plan quotas and availability still apply. For sustained
traffic, use provider capacity and terms that cover the application's usage.
Failed routing returns an error; it never returns
a straight line as a road route. The frontend bundles matching MapLibre JS, CSS
and its worker, and prevents starting navigation without a successful route.

Public pages now render without waiting for a saved session to load. API calls
have a 20-second total deadline, transient authentication failures preserve the
session, logout stops local tracking immediately, ride details open before their
optional panels, query invalidations use TanStack v5 filters, and event filter
requests cancel stale responses. Heavy login artwork is lazy loaded and the home
animation does less work. None of these changes can keep Free Render instances
awake: repeated live health requests for several services exceeded 45 seconds.
Always-on hosting for auth/rides and the services needed by the active flow is
the infrastructure remedy for recurring wake-up delays; plan/price changes need
an explicit spending decision.

Security and correctness fixes cover private/draft event access, RSVP lifecycle
and paid-entry enforcement, sort-specific event cursors and date/location cache
keys, admin analytics authorization, rejected ride invitations, real invitation
API calls, and consistent rental billing (round partial units up; one billing
month is 30 days). Password reset, password change and logout now revoke all of
that user's refresh sessions under a user-row lock. Logout therefore signs out
other devices when their access tokens expire. Other services validate existing
access JWTs until their configured expiry (currently ten minutes); this release
does not promise immediate cross-service access-token revocation. Paid event
checkout is unavailable until a verified payment integration is implemented;
the UI and API no longer report a fake successful purchase.

Before committing, verification included all frontend unit tests and a production
build, zero reported npm vulnerabilities, real Chromium checks for route success
and failure/public loading/ride creation, Java verification (including the
previously disabled concurrent booking test), event PostgreSQL policy/pagination
checks, and both container smoke suites. CI now includes the dependency audit and
fixture-based browser suite. The older manual full-flow browser script is opt-in
with `RIDERSYNC_LIVE_E2E=1` because it needs a local gateway and controlled OTP
fixtures; the hybrid container suite separately tests real service interactions.

**Rollout verified on 17 October 2026:**

- Both application commits (`9571035` and `d56b3eb`) passed every GitHub Actions
  job, including the real GPS upload and live readiness gate. The current code
  run is [39047818934](https://github.com/Edson-Edwin/RiderSync/actions/runs/39047818934).
  The earlier GPS 503 is resolved; `/health` and `/health/ready` now return 200.
  GPS still uses the Catalyst **Development** environment; this verification did
  not promote it to Catalyst Production.
- Vercel Production now has `VITE_CHAT_API_URL` set to the confirmed origin
  `https://ridersync-4o56.onrender.com`. Its subsequent rebuild
  [DWQneSacgjiRFr9JUXFMLteZPMZ1](https://vercel.com/vscodeide/rider-sync/DWQneSacgjiRFr9JUXFMLteZPMZ1)
  is Ready on `d56b3eb`, assigned to `ridersync.edsonedwinninan.online`.
  The public JavaScript bundle contains the correct chat and rides origins.
- Render confirmed successful, Live deployments of auth, rides, rentals and
  events on `d56b3eb`. The unchanged chat and realtime services were also checked.
  All seven backend health/readiness endpoints returned 200. Auth initially
  returned a transient 520 and returned 200 on the follow-up request.
- The hosted rides geocoding endpoint returned five place results. Geocoding,
  chat and events returned CORS headers for the actual frontend domain. An
  anonymous route POST returned 401, confirming that the deployed endpoint
  retains its authentication boundary.

**Limits that still need attention:**

- Free Render instances continue to sleep. Auth, rides and rentals startup logs
  show roughly 85–90 seconds of application startup; always-on instances are
  needed to eliminate recurring cold starts. No plan or billing changes were
  made during this rollout.
- Real inbox delivery and a complete authenticated cloud ride/routing/tracking
  session still need verification with a normal account. Local service and
  browser fixtures do not establish these external outcomes. Health endpoints
  establish availability at the check time, not a production SLA.
- Paid event checkout remains explicitly unavailable until a verified payment
  integration exists. This release does not make every optional feature ready
  for commercial use.

The subsequent Render log inspection confirmed an auth startup taking 86.314
seconds, followed by a graceful idle shutdown. This is direct evidence that
short client deadlines alone cannot resolve Free-instance wake-up latency.
Render's `checksPass` mode requires every detected GitHub check to pass; a failed
Vercel or GPS check can therefore prevent otherwise-tested backend changes from
deploying. Keep those failures visible and verify the actual deployed revision.
See [Render's deployment rules](https://render.com/docs/deploys).

The first Vercel build of this patch correctly stopped on a regression test that
assumed same-origin invitation URLs. Test fixtures now isolate Vite environment
variables and cover both same-origin and split-service invitations. CI runs the
124-test frontend suite with production-style service origins to prevent this
environment difference from being missed again.

### When only one rider is visible

A local GPS marker and a running browser location watcher do not prove that a
location reached the ride's realtime service. The map now shows upload success
separately from local GPS, the count of other live riders, and connection errors.
It requests an initial GPS fix, retries failed uploads, refreshes snapshots every
ten seconds independently of SSE, and refreshes when the page returns to the
foreground or the connection returns. Other riders use a different color from
the green self marker; **Show riders** fits the received positions into view.

Both riders must open the same `/maps/<ride-id>` URL, have
accepted membership, permit browser location access and keep their browser able
to obtain GPS fixes. Background browser suspension cannot provide continuous
tracking. Two separate Chromium sessions test both opening orders, movement and
stop sharing while the streaming endpoint is unavailable. These fixtures do not
establish that a particular phone is currently uploading successfully; use the
map's sharing status to distinguish that from a receiving connection failure.

The production one-way visibility investigation identified a `400 stale location
payload` rejection on the other rider's upload. GPS payloads previously used the
device wall clock, while realtime rejects timestamps older than two minutes or
more than five seconds in the future. The sender now synchronizes against
`GET /api/v1/ws/clock` on the realtime service and advances that time with a
monotonic clock. Event age and stop-event ordering are preserved. Marker expiry
also uses elapsed time so an incorrect viewer clock cannot hide fresh riders.
Server freshness validation remains enabled. The public clock endpoint exposes
only server time and disables caching; location reads and writes still require
authenticated, accepted membership. Updated clients tolerate a 404/405 clock
endpoint during a rolling deployment and synchronize on the next heartbeat once
the new realtime release is live.

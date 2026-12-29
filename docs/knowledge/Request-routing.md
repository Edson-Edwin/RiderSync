---
tags: [gateway, nginx, api, compose, hybrid, routing, ownership, deployment]
---
# Request routing and ownership

Identify the environment first. In development Vite forwards API traffic to its configured proxy target. In Compose the Nginx configuration selects the upstream. For the hybrid deployment, consult the service placements and public origins in its deployment guide. The default local stack runs accounts and group rides. Optional services such as events join the gateway through Docker DNS when their Compose profile starts. A gateway error on an optional route can indicate an inactive profile. The local gateway health probe queries the ride service and its database. See the [local running guide](../../README.adoc) for profile names, build limits and startup commands.

The [Go migration overlays](../go-migration.adoc) keep the same service names, HTTP ports and routes. Check the active image when diagnosing different responses across stages. The one-shot Flyway job uses the original migration files and exits before the Go services start.

| Journey | Start tracing here |
| --- | --- |
| Account, garage, or safety contacts | Auth service and its authorization checks |
| Ride, checkpoint, or organizer role | Ride service and the relevant ride ID |
| Rental availability or booking | Rental service and the listing or booking ID |
| My event tickets | Exact gateway route for the events service under the users URL prefix |
| Group chat and receipts | Chat service, followed by its ride membership check |
| Live position or stream | Realtime owns shared positions in authority mode. GPS forwards legacy uploads and queries the ride set. Rides still owns membership. |

**Example.** When a signed-in rider sees an empty ticket list, inspect the request URL and which upstream served it. The exact ticket route is an exception to the broader users route. Check a synthetic account with a known ticket through the actual gateway and compare the service response. [Bookings and admission](Bookings-and-admission.md) explains the related state transitions.

See the [critical workflow contracts](../critical-workflows.md) before rolling back the ride service after clients start sending publication keys.

Authenticated ride requests in Compose and hybrid deployments verify the session against Auth's versioned database function and the shared Valkey logout record. Ordinary ride reads can continue during an Auth process outage. Inviting someone by email still needs Auth's account directory. The paid hybrid blueprint runs two instances of each Render service. Use the [deployment guide](../HYBRID_DEPLOYMENT.md) for the rollout sequence and connection budget.

The opt-in map pilot also uses the rides prefix. Both the projected REST reads and `POST /api/v1/rides/graphql` go to the ride service in Compose and through the hybrid client's ride origin. With `VITE_RIDE_MAP_CONDITIONAL=true`, the GraphQL web map still rechecks access every five seconds while visible. The service can acknowledge unchanged data after checking membership, route, roster and profile fields. The [pilot guide](../graphql-pilot.adoc) lists the service and client switches and the benchmark command.

See the [release route inventory](../release-routes.md) for client overrides, service owners, optional origins and proxy checks. The [Singapore qualification generator](../../scripts/india_candidate.py) prepares a separate nine-service candidate.

The optional member detail request uses `GET /api/v1/rides/{id}/member-view`. Enable `VITE_RIDE_MEMBER_VIEW=true` only after the Rides endpoint is available. It returns the detail, viewer membership, leadership and roll call in one consistent transaction for the creator or an accepted member. Participant profiles load independently. Never serve this response to public preview viewers or cache it between identities.

## Evidence

- [Compose gateway routing](../../gateway/nginx.conf) `location = /api/v1/users/me/tickets`
- [Development proxy](../../frontend/vite.config.js) `VITE_API_PROXY_TARGET`
- [Hybrid deployment guide](../HYBRID_DEPLOYMENT.md) `Catalyst AppSail`
- [Current session lookup](../../services/ride-service/src/main/java/com/ridersync/rides/security/JwtAuthenticationFilter.java) `sessions.current(jwt,`

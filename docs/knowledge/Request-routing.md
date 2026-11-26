---
tags: [gateway, nginx, api, compose, hybrid, routing, ownership, deployment]
---
# Request routing and ownership

Identify the environment first. In development Vite forwards API traffic to its configured proxy target. In Compose the Nginx configuration selects the upstream. For the hybrid deployment, consult the service placements and public origins in its deployment guide. A green health response only establishes what that particular probe exercised.

| Journey | Start tracing here |
| --- | --- |
| Account, garage, or safety contacts | Auth service and its authorization checks |
| Ride, checkpoint, or organizer role | Ride service and the relevant ride ID |
| Rental availability or booking | Rental service and the listing or booking ID |
| My event tickets | Exact gateway route for the events service under the users URL prefix |
| Group chat and receipts | Chat service, followed by its ride membership check |
| Live position or stream | GPS or realtime service, then the corresponding ride and sharing state |

**Example.** When a signed-in rider sees an empty ticket list, inspect the request URL and which upstream served it. The exact ticket route is an exception to the broader users route. Check a synthetic account with a known ticket through the actual gateway and compare the service response. [Bookings and admission](Bookings-and-admission.md) explains the related state transitions.

See the [critical workflow contracts](../critical-workflows.md) before rolling back the ride service after clients start sending publication keys.

## Evidence

- [Compose gateway routing](../../gateway/nginx.conf) `location = /api/v1/users/me/tickets`
- [Development proxy](../../frontend/vite.config.js) `VITE_API_PROXY_TARGET`
- [Hybrid deployment guide](../HYBRID_DEPLOYMENT.md) `Catalyst AppSail`

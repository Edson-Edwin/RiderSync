# Browser storage and cache behavior

The Arc cookie consent component is adapted from https://uiarc.dev/r/cookie-consent.json,
with its Button and Switch registry dependencies. It uses the existing `framer-motion`
runtime rather than installing another Motion runtime. The project remains npm-based.
React 18 inert attributes and outgoing-face accessibility are adapted locally.

## Consent

`StoragePreferencesProvider` mounts one consent surface. First visits offer equally
weighted accept/refuse actions and a preferences panel. Optional preferences default
off. The floating Cookie settings control and footer button reopen the panel; `/storage`
explains the actual behavior. Account dialogs take priority over consent UI.

| Record | Location | Purpose and lifetime |
| --- | --- | --- |
| `ridersync_storage_consent` | localStorage | Versioned necessary/preferences booleans and choice time; retained until reset, browser clearing, or a policy-version change |
| `ridersync_rental_view` | localStorage, only with preferences enabled | `grid` or `list`; removed immediately when preferences are refused, absent, or invalid |
| Existing sign-in/refresh credentials | localStorage | Essential existing session mechanism; optional preference refusal does not log the user out |
| Existing pending ride code | sessionStorage | Essential invitation flow for the browser session |

No HTTP cookie is added: the backend does not need the browser's display preference
or consent record. These small values therefore do not inflate every request header.
Do not put API payloads, GPS histories, or messages into cookies. No analytics or
marketing scripts are installed by this change, so those unused categories are not shown.
Browser storage failures leave controls usable in memory. Storage events synchronize
choices between tabs. Changing consent in another tab closes any unsaved preference panel.
Essential session/invitation reads also tolerate blocked storage. Failed writes use a
tab-only fallback, including removals, so login/logout and pending invitations do not
throw when browser storage is unavailable. Such sessions cannot survive a page reload.

## Request caches

| Data | Cache | Freshness |
| --- | --- | --- |
| Fingerprinted JS/CSS assets | Existing Vercel/browser immutable cache | One year; new build hashes replace old assets |
| Event discovery, statistics and popular locations | TanStack Query memory | Refetch on entry, discard inactive queries immediately |
| Event detail | TanStack Query memory, keyed by event and viewer | Check access before displaying the event on each visit |
| Nearby-discovery browser fix and city label | TanStack Query memory | Five minutes from the browser fix timestamp; browser permission/location still checked on every mount |
| Other existing queries | Existing TanStack Query policy | Existing per-resource TTLs and mutation invalidation remain in place |

Identical concurrent queries share a request. Event fetches consume cancellation signals.
The event service reads discovery results from PostGIS on every request so an organizer's
visibility change takes effect on the next search.
Bookmark changes patch cached lists and invalidate detail; detail RSVP/bookmark changes
invalidate the event cache. Existing create/update/delete hooks also invalidate event queries.
AuthContext clears query data on logout and account changes, including discovery locations.

API fetches explicitly bypass browser HTTP caches (`cache: 'no-store'`). Only explicit,
resource-aware memory caching is used for these responses. Profile, bookings, messages,
and live positions are not persisted by this work. Live ride GPS retains its separate
high-accuracy watch, upload path, realtime clock, stream, and recovery behavior. It does
not read the nearby-discovery fix. Chat and booking mutation paths are unchanged.

## Offline ride packs

An accepted rider can prepare a pack from ride details while connected, select which contacts to carry, and check coverage and size before saving. The pack includes the ordered stop coordinates, stop notes and organizer briefing. The diagram connects saved waypoints in order. Street maps, turn guidance and live rider positions require other services. Calling a saved number requires phone service.

On the web, open the downloaded HTML file from Downloads after losing signal. All of its contents are in the file. Returning to ride details checks the current itinerary and selected contacts against the last download. The browser records a version digest, download time and selected contact IDs for the signed-in rider. **Forget download record** clears that receipt. Delete the downloaded file separately, especially on a shared device. An organizer cannot recall an exported copy.

On mobile, open **Offline ride packs** from Rides to read the saved copy after restarting. Saved packs use account- and server-scoped secure storage. A connected check compares the latest plan with the saved copy before the rider chooses whether to replace it. Deleting the pack or signing out removes the native copy. The device can learn of a membership revocation when it reconnects.

## Validation

- Unit tests cover TTL reuse/expiry, concurrent request deduplication, cancellation,
  mutation invalidation, HTTP-cache bypass, discovery permission/expiry, storage denial,
  malformed consent, optional-setting withdrawal, and session cache clearing.
- `storage-mobile.spec.js` covers first visits, refusal/acceptance, saved layout after
  reload, withdrawal, cross-tab changes, keyboard Escape/focus, reduced motion, small-phone
  bounds, and actual navigation request counts. It runs in Chromium and CI iPhone WebKit.
- Existing pagination, accounts, rentals, live-rider, chat, and responsive tests remain
  regression checks. Unrelated mobile fixtures seed an essential-only consent decision;
  storage tests exercise first-visit behavior explicitly.

Consent surfaces yield to modal dialogs. The map layer dialog is portaled outside the
map's stacking context so the planner cannot intercept its close button. Map hit-testing
is covered at phone and desktop sizes alongside the consent reopen control.

Safari pointer activation can leave focus on the page body. The consent panel therefore
handles Escape at window level as well as inside the panel, restoring the reopen button.
Chat read receipts recheck current scroll/viewport clipping after 150 ms of settled
layout so WebKit's stale initial intersections cannot read off-screen history. Message
display, delivery acknowledgements, streaming, and GPS do not wait on that read timer.

This reduces repeat requests. It does not remove hosting cold starts or establish a
production-wide latency improvement without measurements from production traffic.

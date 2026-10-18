# Website pagination

RiderSync uses the official Arc UI pagination source from `https://uiarc.dev/r/pagination.json`, installed through the documented manual path into `frontend/src/components/arc/pagination/`. It reuses `framer-motion`, `lucide-react`, and the existing Arc motion tokens. No dependencies, lockfiles, or database schemas changed.

`components/core/AppPagination.jsx` supplies RiderSync theme tokens, loading states, accessible page announcements, responsive sizing, and optional scrolling to newly loaded results for pointer navigation. Keyboard navigation retains its position. Reduced motion disables traveling marks/numbers and smooth scrolling. Exiting animated numbers are inert and removed from the accessibility tree.

## Server-backed collections

| Screen | Request | Numbering | Size |
| --- | --- | --- | --- |
| Rides, My Rides, Past History | `/rides?paginate=true&page=0&limit=24` | API starts at 0; UI starts at 1 | 24 |
| Nearby rental bikes | `/rent/bikes/nearby?paginate=true&page=0&limit=24` | Same | 24 |
| Agency bikes | `/rent/agencies/:id/bikes?paginate=true&page=0&limit=24` | Same | 24 |
| Events | `/events?page=0&limit=20` | Same | 20 |

Opt-in ride/rental responses contain `data`, `total`, and `total_pages`. Existing array responses remain the default for other clients. Numbered event discovery adds total metadata; requests without `page` retain cursor pagination and avoid the count query. Mixing `page` and `cursor` is rejected. Counts share visibility, membership, search, location, category, pricing, and date predicates with their corresponding list queries. Ordering includes stable ID tie-breakers.

Ride pages also return `joined_ids` for the visible records, using one bounded batch query. A rider's View/Join state does not depend on which membership records appear in another page. Count, waypoint, photo, and association queries remain batched; rendering a page does not create per-item requests.

Page state resets synchronously when filters change, preventing requests for an old page with new filters. Out-of-range pages clamp after collections shrink. Requests accept cancellation, event discovery rejects stale responses, and pagination disables navigation during a fetch. Searches and filters apply before paging in the database. Dashboard aggregates continue to use complete collections. Discovery maps show the current results page; the agency map retains its complete collection.

## Complete collections

`hooks/useCollectionPage.js` paginates complete API collections after filtering. It is used for admin users, owner fleet listings and bookings, the rider's rental listings and bookings, rental agency discovery, event tickets, and ride invitations. These endpoints still fetch their complete collections; this change bounds rendered rows without changing their API contracts. Dashboard statistics continue to use the full collections. Deleting the final row on a page clamps the page automatically.

Chat keeps its chronological “Load earlier messages” behavior; booking calendars remain schedule views.

## Rollout and verification

Deploy the ride, rental, and event services **before** deploying the frontend so the numbered controls receive complete counts. The parser can read legacy short-array fixtures, but full numbered navigation requires the new metadata. No data migration is needed.

Checks cover database visibility and filtered totals, empty/out-of-range pages, all six event sort modes, cursor compatibility, current-page membership, native page bounds, filter resets, stale event responses, deletion clamping, complete-collection paging, 320px/390px layouts, mark alignment after resize, pointer result scrolling, keyboard activation, and reduced motion. Browser checks run in Chromium and iPhone WebKit through CI.

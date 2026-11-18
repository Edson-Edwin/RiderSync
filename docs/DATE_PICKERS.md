# Website date pickers

All React website date fields use Arc UI. Rental pickup/return and events with an end date use the date-range picker. Ride departure, events without an end date, rider/profile setup birthdays, and agency license validity use the single-date picker. Time inputs and the agency's booking-calendar view retain their existing behavior.

The source was installed from the official `https://uiarc.dev/r/{name}.json` registry with the shadcn CLI. The repository uses npm, so installation used `npx shadcn@latest add @uiarc/date-picker @uiarc/arc-foundation --yes`; no second package-manager lockfile was introduced. `frontend/components.json` records the registry and source locations.

The range picker was copied from the official `https://uiarc.dev/r/date-range-picker.json` registry using its documented manual installation path. Existing calendar, foundation, and motion-token files were preserved so local accessibility/theme adaptations were not overwritten. It reuses installed dependencies; no package or lockfile changes were needed.

Application forms import `components/core/DateField.jsx` or `components/core/DateRangeField.jsx`. Their form values are local `YYYY-MM-DD` strings; the adapters convert them to/from Arc's local `Date` objects. A noninteractive input retains native required/min/max validation and FormData support. Only the Arc trigger is exposed to users. Form state, API date-only payloads, null clearing, and existing business validation are preserved.

Local adaptations to the Arc source:

- Use the existing `framer-motion` runtime instead of adding another motion package.
- Scope foundation tokens and focus styles to `.arc-date-theme`, preserving the rest of RiderSync's theme.
- Place the popover in the browser's top layer, retaining its DOM ancestry for form/modal focus behavior. Keep it within the visual viewport and reposition on scroll/resize.
- Add month/year selectors for efficient birthdays and distant dates, plus bounds-aware initial months and Today navigation.
- Preserve Escape, arrow-key navigation, focus restoration, reduced motion, Clear, and animated date/month transitions. Only one picker opens at a time.

`lib/localDate.js` keeps calendar days out of UTC parsing and converts local departure date/time to an ISO instant for both ride creation paths. The map publish flow now includes the selected schedule.

Regression checks include form validation, bounds, leap dates, timezone round-trips, profile/agency save-and-reload, rental date selection, ride date retention, mobile clipping/viewport bounds, keyboard focus, and Chromium/iPhone WebKit interactions. Happy DOM unit tests use Motion's JavaScript animation path because its partial WAAPI rejects animations during ordinary cleanup; actual animation behavior is tested in browsers.

Range selection stays draft until Apply. Cancel, Escape, and outside clicks preserve saved values. Both endpoint strings update together. The range control switches between two months on wide screens and one month on phones, honors reduced motion, and stays within the visual viewport using a native top-layer popover. Reporting presets are omitted for booking forms. The locally declared `minimumDaysBetween` prop prevents zero-day daily/monthly rentals while allowing same-day hourly rentals; hourly times remain separate. Clearing a time safely disables booking instead of constructing an invalid date. Rental return dates keep their original API meaning (no extra day is added).

### Event schedules

Web and mobile organizers enter times in their device’s local timezone. Requests carry RFC 3339 timestamps with an explicit UTC offset or `Z`. For example, 00:15 on 9 April in India is 18:45 UTC on 8 April. An end time, when supplied, must be strictly later than the start.

| Event state | Organizer edits |
| --- | --- |
| New, draft or upcoming | Set a future start. Publishing a draft also requires a future start. |
| Ongoing, or published with a start that has passed | Keep the original start. A changed end must be in the future, or the organizer can remove it. |
| Completed | Correct the historical record using dates in the past. |
| Cancelled | Keep the saved schedule. |

A PATCH can omit either timestamp to preserve it, including seconds and fractional seconds. To remove an optional end, send `"end_at": null`. Malformed timestamp values return HTTP 400. Schedule rule violations return HTTP 422. Both responses identify the field so clients can display the error beside its control.

Range regressions cover Apply/Cancel/Escape, bounds, minimum duration, reverse selection, native form values, narrow/short-screen clipping, keyboard focus, wide/reduced-motion mode, actual hourly booking payloads, and event save/reload/removal in a non-UTC timezone. The event-service race suite also checks omitted/null/valid/invalid end-date updates.

The Flutter app uses separate Dart widgets; these React components apply to the responsive website. Review the local adaptations when reinstalling/upgrading Arc source so CLI overwrites do not remove them.

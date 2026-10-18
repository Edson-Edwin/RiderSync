# Website date pickers

All nine React website date fields use the Arc UI date picker: ride departure, event start/end, rental start/end, rider profile birthday, profile setup birthday, agency onboarding license validity, and agency profile license validity. Time inputs and the agency's booking-calendar view retain their existing behavior.

The source was installed from the official `https://uiarc.dev/r/{name}.json` registry with the shadcn CLI. The repository uses npm, so installation used `npx shadcn@latest add @uiarc/date-picker @uiarc/arc-foundation --yes`; no second package-manager lockfile was introduced. `frontend/components.json` records the registry and source locations.

Application forms import `components/core/DateField.jsx`. Its value is a local `YYYY-MM-DD` string; the adapter converts it to/from the Arc component's local `Date` object. A noninteractive input retains native required/min/max validation and FormData support. Only the Arc trigger is exposed to users. Form state, API date-only payloads, null clearing, and existing business validation are preserved.

Local adaptations to the Arc source:

- Use the existing `framer-motion` runtime instead of adding another motion package.
- Scope foundation tokens and focus styles to `.arc-date-theme`, preserving the rest of RiderSync's theme.
- Place the popover in the browser's top layer, retaining its DOM ancestry for form/modal focus behavior. Keep it within the visual viewport and reposition on scroll/resize.
- Add month/year selectors for efficient birthdays and distant dates, plus bounds-aware initial months and Today navigation.
- Preserve Escape, arrow-key navigation, focus restoration, reduced motion, Clear, and animated date/month transitions. Only one picker opens at a time.

`lib/localDate.js` keeps calendar days out of UTC parsing and converts local departure date/time to an ISO instant for both ride creation paths. The map publish flow now includes the selected schedule.

Regression checks include form validation, bounds, leap dates, timezone round-trips, profile/agency save-and-reload, rental date selection, ride date retention, mobile clipping/viewport bounds, keyboard focus, and Chromium/iPhone WebKit interactions. Happy DOM unit tests use Motion's JavaScript animation path because its partial WAAPI rejects animations during ordinary cleanup; actual animation behavior is tested in browsers.

The Flutter app uses separate Dart widgets; these React components apply to the responsive website. Review the local adaptations when reinstalling/upgrading Arc source so CLI overwrites do not remove them.

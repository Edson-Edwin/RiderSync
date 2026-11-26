# Web client

Work from `frontend/` for the commands below. Use Node 22 and the committed npm lockfile. On a fresh checkout run `npm ci`. Start Vite with `npm run dev -- --host 127.0.0.1 --strictPort`. Vite listens on port 3000 and forwards API and WebSocket requests to port 8001 by default.

- Follow a user journey from `src/App.jsx` through its component and the existing client in `src/api.js`, `src/chatApi.js`, or `src/rentApi.js`. Check `src/apiRouting.js` when changing which service owns a path. Values supplied as `VITE_*` are public build inputs.
- Keep query data scoped to the signed-in identity and resource. On account, membership, or permission changes, remove stale private content. For writes that support retries, preserve the same idempotency key for the same intent.
- Exercise forms with rejected input and server errors as well as success. For sheets and map controls, check keyboard focus, touch targets, scroll/drag interaction, and the existing mobile viewport scenarios.
- Run the closest Vitest file with one worker, for example `npm test -- --maxWorkers=1 src/__tests__/apiRouting.test.js`. Run `npm run build` for bundling, environment, or lazy-loading changes.
- For browser interaction changes use the affected Playwright spec. For example, `npm run test:e2e -- e2e/ride-sheet-mobile.spec.js --project=webkit-mobile --workers=1` uses the installed WebKit browser and the configured web server. Keep fixture-backed browser results distinct from checks against real services.

// From frontend/, after npm ci and npx playwright install chromium, run
// node scripts/browser-publication.cjs <token-file> <local-gateway-origin> [local-vite-origin]
//
// Use a disposable signed-in rider. This creates one private ride and prints its
// ID and title for database assertions. The optional existing Vite server must
// proxy /api to the supplied gateway. Otherwise this script starts its own Vite
// server on a loopback port and shuts it down when the browser check finishes.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { chromium } = require('@playwright/test');

function localOrigin(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/' || url.username || url.password || url.hash || url.search) {
    throw Error('Use a local HTTP or HTTPS origin without credentials, a path, query or fragment.');
  }
  return url.origin;
}

async function run() {
  const [tokenFile, gateway, existingVite] = process.argv.slice(2);
  if (!tokenFile || !gateway || process.argv.length > 5) {
    throw Error('Usage: node scripts/browser-publication.cjs <token-file> <local-gateway-origin> [local-vite-origin]');
  }
  const gatewayOrigin = localOrigin(gateway);
  const token = readFileSync(tokenFile, 'utf8').trim();
  if (!token) throw Error('The token file is empty.');

  let server, browser;
  try {
    let viteOrigin;
    if (existingVite) {
      viteOrigin = localOrigin(existingVite);
    } else {
      const { createServer } = await import('vite');
      server = await createServer({
        root: resolve(__dirname, '..'),
        logLevel: 'error',
        server: { host: '127.0.0.1', port: Number(process.env.PUBLICATION_BROWSER_PORT || 0), strictPort: true, open: false, proxy: { '/api': { target: gatewayOrigin, changeOrigin: true } } },
      });
      await server.listen();
      viteOrigin = localOrigin(server.resolvedUrls.local[0]);
    }

    browser = await chromium.launch();
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin !== viteOrigin) return route.abort('blockedbyclient');
      return route.continue();
    });
    const start = viteOrigin + '/publication-smoke';
    await page.route(start, route => route.fulfill({ contentType: 'text/html', body: '<title>Ride recovery check</title>' }));
    await page.goto(start);
    await page.evaluate(async jwt => (await import('/src/api.js')).setAuthToken(jwt), token);

    const title = 'chromium-recovery-' + randomUUID();
    let first, failure, calls = 0;
    await page.route(viteOrigin + '/api/v1/rides', async route => {
      try {
        const request = route.request();
        assert.equal(request.method(), 'POST');
        ++calls;
        const key = request.headers()['idempotency-key'];
        assert.match(key, /^[0-9a-f-]{36}$/i);
        if (calls === 1) {
          // Let the gateway finish the actual POST, then drop only its reply to Chromium.
          const reply = await route.fetch({ maxRedirects: 0, timeout: 20000 });
          assert.equal(reply.status(), 200, `The initial gateway publication returned HTTP ${reply.status()}`);
          const { id } = await reply.json();
          assert.match(id, /^[0-9a-f-]{36}$/i);
          first = { id, key, body: request.postData() };
          return await route.abort('failed');
        }
        assert.equal(calls, 2);
        assert.equal(key, first.key, 'The retry used a different publication key');
        assert.equal(request.postData(), first.body, 'The replay changed the request body');
        return await route.continue();
      } catch (error) {
        failure = error;
        await route.abort('failed').catch(() => {});
      }
    });

    const lost = await page.evaluate(async title => {
      const { RidesAPI } = await import('/src/api.js');
      try {
        await RidesAPI.create({ title, privacy: 'PRIVATE', waypoints: [
          { sequence_order: 0, latitude: 1, longitude: 1 },
          { sequence_order: 1, latitude: 1.01, longitude: 1.01 },
        ] });
        return false;
      } catch { return true; }
    }, title);
    if (failure) throw failure;
    assert.ok(lost && first, 'The browser did not observe the dropped successful response');

    await page.reload();
    const recovered = await page.evaluate(async () => {
      const { RidesAPI } = await import('/src/api.js');
      const pending = RidesAPI.pendingPublication();
      if (!pending) throw Error('The saved intent was missing after reload');
      const ride = await RidesAPI.retryPublication(pending.key);
      return { id: ride.id, cleared: RidesAPI.pendingPublication() === null };
    }).catch(error => { throw failure || error; });
    assert.equal(calls, 2);
    assert.deepEqual(recovered, { id: first.id, cleared: true });

    const persisted = await context.request.get(gatewayOrigin + '/api/v1/rides/' + first.id, {
      headers: { Authorization: 'Bearer ' + token }, maxRedirects: 0, timeout: 20000,
    });
    assert.equal(persisted.status(), 200, 'The supplied gateway could not read the recovered ride');
    assert.equal((await persisted.json()).title, title);
    console.log(JSON.stringify({ recovered: true, id: first.id, title }));
  } finally {
    try { await browser?.close(); } finally { await server?.close(); }
  }
}

run().catch(error => {
  // Playwright adds request headers to its multiline diagnostics. Keep credentials out of CI logs.
  console.error(String(error.message).split('\n')[0]);
  process.exitCode = 1;
});

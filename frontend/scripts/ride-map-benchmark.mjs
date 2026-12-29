// Launched by RideMapBenchmarkTest. Credentials are restricted to its loopback fixture.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const env = process.env;
const service = new URL(env.MAP_PILOT_SERVICE);
assert.equal(service.hostname, '127.0.0.1');
const token = env.MAP_PILOT_TEST_TOKEN;
const id = env.MAP_PILOT_RIDE;
const viewer = env.MAP_PILOT_VIEWER;
const phase = env.MAP_PILOT_PHASE || 'calibrate';
assert.ok(['calibrate', 'compare'].includes(phase));
const modes = phase === 'calibrate' ? ['baseline'] : ['baseline', 'rest', 'graphql'];
const samples = Number(env.MAP_PILOT_SAMPLES || 100);
const windowMs = Number(env.MAP_PILOT_SECONDS || 60) * 1000;
assert.ok(Number.isInteger(samples) && samples > 0 && windowMs >= 1000 && windowMs <= 60_000);
const output = env.MAP_PILOT_OUTPUT;
assert.ok(output && isAbsolute(output), 'Choose an absolute, unused MAP_PILOT_OUTPUT directory');
const frozen = phase === 'compare' ? JSON.parse(readFileSync(env.MAP_PILOT_TARGET, 'utf8')) : null;
if (frozen) assert.ok(Number.isFinite(frozen.target_p95_ms), 'Freeze the calibration target before comparing arms');
mkdirSync(output, { recursive: true });
const sampleFile = join(output, 'sessions.jsonl');
writeFileSync(sampleFile, '', { flag: 'wx' });
const temp = mkdtempSync(join(tmpdir(), 'ridersync-map-build-'));
const servers = new Map();
let browser;
const realReads = new Set([id, ...modes.map(mode => env['MAP_PILOT_REVOKE_' + mode])].filter(Boolean)
  .flatMap(rideId => ['', '/participants', '/map', '/leadership'].map(s => '/api/v1/rides/' + rideId + s)));
const graphql = '/api/v1/rides/graphql';
const accepted = { member: true, status: 'ACCEPTED', role: 'RIDER', user_id: viewer };
const network = { offline: false, latency: 80, downloadThroughput: 1_250_000, uploadThroughput: 250_000 };
const networkName = env.MAP_PILOT_NETWORK || 'mobile';
assert.ok(['ordinary', 'mobile'].includes(networkName));
const git = (...args) => execFileSync('git', ['-C', '..', ...args], { encoding: 'utf8' }).trim();
function sourceFingerprint() {
  const files = git('ls-files', '-co', '--exclude-standard', '--', 'frontend/src', 'frontend/scripts',
    'frontend/package*.json', 'frontend/vite.config.js', 'services/ride-service/src', 'services/ride-service/pom.xml');
  const hash = createHash('sha256');
  for (const file of files.split('\n').filter(Boolean).sort()) {
    hash.update(file);
    try { hash.update(readFileSync(resolve('..', file))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return hash.digest('hex');
}

async function verifyWireContracts(rideId, size) {
  const ridePath = '/api/v1/rides/' + rideId;
  const counts = {};
  async function read(label, path, operationName, extensions) {
    const response = await fetch(new URL(path, service), {
      method: operationName ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: operationName ? JSON.stringify({ operationName, variables: { rideId }, extensions }) : undefined,
    });
    assert.equal(response.status, 200, label);
    const text = await response.text();
    const json = JSON.parse(text);
    assert.ok(!json.errors?.length, label);
    assert.ok(response.headers.has('X-Test-Sql'), 'Missing fixture counters');
    counts[label] = { sql: Number(response.headers.get('X-Test-Sql')),
      profileBatches: Number(response.headers.get('X-Test-Profile-Batches')), gzipBodyBytes: gzipSync(text).length };
    return operationName && !extensions ? json.data : json;
  }
  const ride = await read('ride', ridePath);
  const roster = await read('roster', ridePath + '/participants');
  await read('leadership', ridePath + '/leadership');
  assert.ok(counts.leadership.sql > 0, 'JDBC leadership reads must be counted');
  assert.equal(roster.length, size);
  assert.equal(ride.waypoints.length, 2);
  if (phase === 'compare') {
    const rest = await read('mapRest', ridePath + '/map');
    const graph = await read('mapGraphQL', graphql, 'RideMap');
    assert.deepEqual(graph, rest);
    const initial = await read('mapInitial', graphql, 'RideMap', { mapRevision: '' });
    assert.deepEqual(initial.data, graph);
    const { mapRevision } = initial.extensions;
    assert.equal(mapRevision.length, 43);
    const checked = await read('mapChecked', graphql, 'RideMap', { mapRevision });
    assert.deepEqual(checked, { data: null, extensions: { mapRevision, unchanged: true } });
    assert.equal(counts.mapChecked.profileBatches, counts.mapGraphQL.profileBatches);
    assert.equal(counts.mapChecked.sql, counts.mapGraphQL.sql);
    assert.equal(rest.ride.id, ride.id);
    assert.equal(rest.participants.length, size);
    const names = await read('namesRest', ridePath + '/participant-names');
    const { participants } = await read('namesGraphQL', graphql, 'RollCallNames');
    assert.deepEqual(participants, names);
    assert.equal(names.length, size);
    assert.deepEqual(Object.keys(names[0]).sort(), ['full_name', 'user_id']);
  }
  return counts;
}

async function serveApi(req, res, next) {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (!path.startsWith('/api/v1/')) return next();
  let status = 200, sql = 0, batches = 0, fieldErrors = 0, unchanged = 0, payload;
  try {
    if ((req.method === 'GET' && realReads.has(path)) || (path === graphql && req.method === 'POST')) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await fetch(new URL(path, service), {
        method: req.method, redirect: 'error',
        headers: { Authorization: req.headers.authorization || '', 'Content-Type': 'application/json' },
        body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
      });
      status = response.status;
      if (response.ok) assert.ok(response.headers.has('X-Test-Sql'), 'Missing fixture counters');
      sql = Number(response.headers.get('X-Test-Sql'));
      batches = Number(response.headers.get('X-Test-Profile-Batches'));
      payload = await response.text();
      if (response.ok && payload) {
        const json = JSON.parse(payload);
        fieldErrors = json.errors?.length || 0;
        if (path === graphql && !fieldErrors) {
          const sent = JSON.parse(Buffer.concat(chunks).toString());
          if (json.extensions?.unchanged === true) {
            assert.equal(json.data, null);
            assert.equal(json.extensions.mapRevision.length, 43);
            assert.equal(json.extensions.mapRevision, sent.extensions.mapRevision);
            unchanged = 1;
          } else {
            assert.equal(json.data.ride.id, sent.variables.rideId);
            assert.ok(Array.isArray(json.data.participants));
          }
        }
      }
      if (!response.ok) payload = JSON.stringify({ message: 'Ride service rejected the request.' });
    } else {
      let fixture = [];
      if (path === '/api/v1/users/me') fixture = { id: viewer, full_name: 'Benchmark rider', role: 'USER' };
      else if (path.endsWith('/membership')) fixture = accepted;
      else if (path.endsWith('/calculate-route')) fixture = {
        geometry: { type: 'LineString', coordinates: [[76.7, 9.2], [76.702, 9.202]] },
        distance_meters: 400, duration_seconds: 60, instructions: [],
      };
      else if (path.endsWith('/ws/clock')) fixture = { server_time: new Date().toISOString() };
      payload = JSON.stringify(fixture);
    }
  } catch {
    status = 502;
    payload = '{"message":"Benchmark fixture failed"}';
  }
  const data = gzipSync(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': data.length,
    'Cache-Control': 'no-store', 'Server-Timing': `sql;dur=${sql}, profiles;dur=${batches}, errors;dur=${fieldErrors + Number(status >= 400)}, unchanged;dur=${unchanged}`,
  });
  res.end(data);
}

async function start(mode) {
  const outDir = join(temp, mode);
  // Release each bundler's memory before the first timed browser session.
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', outDir, '--logLevel', 'error'],
    { env: { ...env, VITE_RIDE_MAP_READ_MODE: mode, VITE_RIDE_MAP_CONDITIONAL: String(mode === 'graphql') },
      stdio: ['ignore', 'inherit', 'inherit'] });
  const server = await preview({ logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: 0, proxy: {} },
    plugins: [{ name: 'benchmark-api', configurePreviewServer(server) { server.middlewares.use(serveApi); } }] });
  servers.set(mode, server);
}

function observeOpen() {
  const start = performance.now();
  const sample = window.mapSample = { start, waypointMs: null, rosterMs: null };
  function frame() {
    const now = performance.now();
    if (sample.rosterMs === null && document.querySelector('[data-roster-state="ready"]')) sample.rosterMs = now - start;
    if (sample.waypointMs === null) {
      const pins = [...document.querySelectorAll('.maplibregl-marker')].filter(pin => {
        const r = pin.getBoundingClientRect();
        return r.width && r.height && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
      });
      if (['S', 'E'].every(label => pins.some(pin => pin.textContent === label))) sample.waypointMs = now - start;
    }
    if ((sample.waypointMs === null || sample.rosterMs === null) && now - start < 60_000) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

async function run(mode, revokeRide) {
  const server = servers.get(mode);
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1000, height: 760 } });
  let measuring = false, browserErrors = 0;
  try {
    await context.addInitScript(value => {
      localStorage.setItem('ridersync_token', value);
      localStorage.setItem('ridersync_storage_consent', JSON.stringify({ value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString() }));
      performance.setResourceTimingBufferSize(4000);
    }, token);
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.hostname === 'basemaps.cartocdn.com') return route.fulfill({ json: {
        version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef5f3' } }],
      } });
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', () => { if (measuring) browserErrors++; });
    page.on('requestfailed', request => {
      if (measuring && request.url().startsWith(origin + '/api/') && request.failure()?.errorText !== 'net::ERR_ABORTED') browserErrors++;
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await page.goto(origin + '/rides/' + (revokeRide || id));
    const open = page.getByRole('button', { name: 'View Map', exact: true });
    await open.waitFor({ timeout: 30000 });
    if (networkName === 'mobile') await cdp.send('Network.emulateNetworkConditions', network);
    await page.evaluate(`document.addEventListener('click', ${observeOpen.toString()}, {capture:true, once:true})`);
    measuring = true;
    await open.click();
    await page.waitForFunction(() => window.mapSample, undefined, { timeout: 3000 });
    if (revokeRide) {
      await page.waitForFunction(() => window.mapSample.rosterMs !== null && window.mapSample.waypointMs !== null);
      const response = await fetch(new URL('/api/v1/rides/' + revokeRide + '/participants/' + viewer, service), {
        method: 'DELETE', headers: { Authorization: 'Bearer ' + env.MAP_PILOT_OWNER_TOKEN },
      });
      assert.equal(response.status, 204, 'Fixture organizer must remove the synthetic viewer');
      const removedAt = performance.now();
      const verify = await fetch(new URL('/api/v1/rides/' + revokeRide, service), { headers: { Authorization: 'Bearer ' + token } });
      assert.equal(verify.status, 403, 'Removed viewer must lose private ride access');
      const statuses = new Set();
      page.on('response', r => { if (r.url().startsWith(origin + '/api/v1/rides/')) statuses.add(r.status()); });
      try {
        await page.getByRole('heading', { name: 'Ride map unavailable' }).waitFor({ timeout: 15000 });
      } catch (error) {
        throw new Error(`${mode} revocation: map still mounted=${await page.locator('.ride-map-view').count() > 0}, ride HTTP statuses=[${[...statuses]}]`, { cause: error });
      }
      assert.equal(await page.locator('.ride-map-view').count(), 0);
      return { mode, removalToBlockedMs: performance.now() - removedAt };
    }
    const elapsed = await page.evaluate(() => performance.now() - window.mapSample.start);
    await sleep(Math.max(0, windowMs - elapsed));
    return { ...await page.evaluate(limit => {
      const { start, rosterMs, waypointMs } = window.mapSample;
      const requests = performance.getEntriesByType('resource').filter(entry => entry.startTime >= start &&
        entry.responseEnd <= start + limit && new URL(entry.name).pathname.startsWith('/api/v1/'));
      const count = name => requests.reduce((sum, r) => sum + (r.serverTiming.find(t => t.name === name)?.duration || 0), 0);
      const rosterEnds = requests.filter(r => ['participants', 'graphql', 'map'].includes(new URL(r.name).pathname.split('/').at(-1))
        && !r.serverTiming.some(t => t.name === 'errors' && t.duration > 0)).map(r => r.responseEnd - start).sort((a, b) => a - b);
      const boundaries = [0, ...rosterEnds, limit];
      return {
        waypointMs: waypointMs !== null && waypointMs <= limit ? waypointMs : null,
        rosterMs: rosterMs !== null && rosterMs <= limit ? rosterMs : null,
        bytes: requests.reduce((sum, r) => sum + r.encodedBodySize, 0), requests: requests.length,
        sql: count('sql'), profileBatches: count('profiles'), errors: count('errors'),
        rosterReads: rosterEnds.length, unchangedReads: count('unchanged'),
        maxRosterGapMs: Math.max(...boundaries.slice(1).map((end, i) => end - boundaries[i])),
        operations: [...new Set(requests.map(r => new URL(r.name).pathname.split('/').at(-1)).filter(name =>
          ['graphql', 'map', 'participants', 'leadership'].includes(name)))],
      };
    }, windowMs), browserErrors };
  } finally { await context.close(); }
}

try {
  const size = Number(env.MAP_PILOT_RIDERS || 10);
  const work = {};
  for (const n of phase === 'compare' ? [2, 10, 50, 100] : [size]) {
    work[n] = await verifyWireContracts(env['MAP_PILOT_RIDE_' + n] || id, n);
  }
  writeFileSync(join(output, 'service-work.json'), JSON.stringify(work, null, 2));
  if (phase === 'compare') {
    for (const name of Object.keys(work[2])) {
      for (const n of [10, 50, 100]) {
        assert.equal(work[n][name].sql, work[2][name].sql, name + ' SQL should be bounded across roster sizes');
        assert.equal(work[n][name].profileBatches, work[2][name].profileBatches, name + ' profile batches should be bounded');
      }
    }
  }
  for (const mode of modes) await start(mode);
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  writeFileSync(join(output, 'environment.json'), JSON.stringify({
    runId: randomUUID(), phase, samples, windowMs, conditionalGraphQL: true,
    riders: Number(env.MAP_PILOT_RIDERS || 10), profileDelayMs: Number(env.MAP_PILOT_PROFILE_MS || 0),
    revision: git('rev-parse', 'HEAD'), sourceSha256: sourceFingerprint(), browser: browser.version(),
    cpu: cpus()[0].model, node: process.version, jdk: env.MAP_PILOT_JDK, network: networkName === 'mobile' ? network : networkName,
    concurrency: 1, cache: 'fresh browser context per open', server: 'local Spring Boot and PostgreSQL 15; fixture auth, profiles, tiles, routing and live services',
  }, null, 2));
  for (let batch = 1; batch <= 2; batch++) {
    for (let i = 0; i < samples; i++) {
      for (let offset = 0; offset < modes.length; offset++) {
        const mode = modes[(i + offset + batch - 1) % modes.length];
        const sample = await run(mode);
        appendFileSync(sampleFile, JSON.stringify({ batch, index: i, mode, ...sample }) + '\n');
        if (!sample.bytes || !sample.sql || !sample.operations.includes({ rest: 'map', graphql: 'graphql', baseline: 'participants' }[mode])) {
          throw Error('Map operation or counter missing. Inspect the aggregate session row.');
        }
        if (sample.waypointMs === null || sample.rosterMs === null) console.log(`Readiness timeout in ${mode} batch ${batch}, open ${i + 1}`);
      }
    }
    console.log(`Completed ${phase} batch ${batch} (${samples} sessions per arm).`);
  }
  if (phase === 'compare') {
    const removals = [];
    for (const mode of modes) removals.push(await run(mode, env['MAP_PILOT_REVOKE_' + mode]));
    writeFileSync(join(output, 'revocation.json'), JSON.stringify(removals, null, 2));
  }
} finally {
  if (browser) await browser.close();
  for (const server of servers.values()) await server.close();
  rmSync(temp, { recursive: true, force: true });
}

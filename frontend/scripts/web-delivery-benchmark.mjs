// Run after npm run build. No remote assets or services are needed.
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const root = path.resolve(process.argv[2] || 'dist');
// --live-workload adds changing speed and heading, post-GC heap measurement
// and a simulated visibility change. This does not measure battery discharge.
const live = process.argv.includes('--live-workload');
// Feed the same fixes in the format actually requested by each build.
const negotiated = process.argv.includes('--negotiated');
const flushBytes = process.argv.includes('--small-batches') ? 2048 : 16384;
const browser = await chromium.launch({ headless: true });
const measure = async route => {
  const peers = route === '/maps/fixture';
  const roster = Array.from({ length: 99 }, (_, i) => ({ user_id: 'fixture-' + i, status: 'ACCEPTED' }));
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' });
  const files = new Map();
  const errors = [];
  let snapshots = 0;
  page.on('pageerror', error => errors.push(error.name));
  if (route !== '/') await page.addInitScript(() => localStorage.setItem('ridersync_token', 'local-fixture'));
  if (peers) await page.addInitScript(() => {
    window.__RIDERSYNC_MEASURE_PEER_FRAMES__ = true;
    window.EventSource = class extends EventTarget {
      constructor(url) {
        super();
        this.url = url;
        window.fixtureStream = this;
        setTimeout(() => this.onopen?.({}), 0);
        this.timer = setInterval(() => this.dispatchEvent(new Event('pulse')), 1000);
      }
      close() { this.closed = true; clearInterval(this.timer); }
    };
  });
  await page.route('**/*', async request => {
    const url = new URL(request.request().url());
    if (peers && url.hostname === 'basemaps.cartocdn.com') {
      return request.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] } });
    }
    if (url.origin !== 'http://localhost') return request.abort();
    if (peers && url.pathname === '/api/v1/rides/fixture') {
      return request.fulfill({ json: { id: 'fixture', creator_id: 'local-rider', waypoints: [] } });
    }
    if (peers && url.pathname === '/api/v1/rides/fixture/participants') return request.fulfill({ json: roster });
    if (peers && url.pathname === '/api/v1/ws/locations') {
      snapshots++;
      return request.fulfill({ json: [] });
    }
    if (url.pathname === '/api/v1/users/me') return request.fulfill({ json: { id: 'local-rider', full_name: 'Fixture' } });
    if (url.pathname.startsWith('/api/')) return request.fulfill({ json: [] });
    const file = path.join(root, url.pathname === route ? 'index.html' : url.pathname);
    if (!file.startsWith(root + path.sep) || !(await stat(file).catch(() => null))?.isFile()) {
      return request.fulfill({ status: 404, body: '{}' });
    }
    if (/\.(js|css|mjs)$/.test(file)) files.set(file, gzipSync(await readFile(file), { level: 9 }).length);
    await request.fulfill({ path: file });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const initial = await metrics();
  await page.goto('http://localhost' + route);
  if (route.startsWith('/maps')) await page.locator('.maplibregl-canvas').waitFor({ state: 'visible', timeout: 10000 });
  else await page.locator('main').first().waitFor({ state: 'visible', timeout: 10000 });
  const readyMs = await page.evaluate(() => Math.round(performance.now()));
  let peerFrames;
  let workload;
  if (peers) {
    await page.waitForFunction(() => !!window.fixtureStream?.onmessage, null, { timeout: 6000 });
    const tuples = negotiated && await page.evaluate(() => new URL(window.fixtureStream.url, location.origin).searchParams.get('batch') === '2');
    const batchOfFixes = step => page.evaluate(({ step, live, tuples, flushBytes }) => {
      if (window.fixtureStream.closed) return 0;
      const timestamp = new Date().toISOString();
      let rows = '';
      const send = data => {
        // Fixture identifiers and times are ASCII, so code units match UTF-8.
        window.fixtureBytes = (window.fixtureBytes ?? 0) + data.length + 8;
        window.fixtureLines = (window.fixtureLines ?? 0) + 1;
        window.fixtureStream.onmessage({ data });
      };
      for (let i = 0; i < 99; i++) {
        const fix = { timestamp, user_id: 'fixture-' + i,
          latitude: 9.18 + Math.floor(i / 10) * 0.004,
          longitude: 76.68 + (i % 10) * 0.004 + step * 0.0001,
          ...(live && { speed_kmh: 35 + step, heading: 90 + step }) };
        if (!tuples) {
          send(JSON.stringify(fix));
          continue;
        }
        rows += (rows ? ',' : '[') + JSON.stringify([fix.user_id, timestamp, fix.latitude, fix.longitude, fix.speed_kmh ?? 0, fix.heading ?? 0, null]);
        // Mirror the realtime writer's flush threshold, including 'data: '.
        if (rows.length + 6 >= flushBytes) {
          send(rows + ']');
          rows = '';
        }
      }
      if (rows) send(rows + ']');
      return 99;
    }, { step, live, tuples, flushBytes });
    const start = await metrics();
    for (let batch = 0; batch < 4; batch++) {
      await batchOfFixes(batch);
      await page.waitForTimeout(1000);
    }
    peerFrames = await page.evaluate(() => ({
      eventBytes: window.fixtureBytes, eventLines: window.fixtureLines,
      markers: document.querySelectorAll('.gmaps-rider-wrapper').length,
      absolute: [...document.querySelectorAll('.gmaps-rider-wrapper')].every(el => getComputedStyle(el).position === 'absolute'),
      ...window.riderSyncPeerFrameTiming?.(),
    }));
    if (live) {
      const active = await metrics();
      await cdp.send('HeapProfiler.collectGarbage');
      const heap = await metrics();
      if (negotiated) {
        // Verify retained full frames outside the timed movement workload.
        await page.evaluate(() => window.fixtureStream.onmessage({ data: JSON.stringify({
          user_id: 'fixture-0', ride_id: 'fixture', latitude: 9.18, longitude: 76.6803,
          offline: true, age_seconds: 31, timestamp: new Date().toISOString(),
        }) }));
        await page.locator('.gmaps-rider-wrapper.is-offline').waitFor({ timeout: 2000 });
      }
      const visibility = hidden => page.evaluate(hidden => {
        Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
        Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
      const previous = snapshots;
      await visibility(true);
      const background = await metrics();
      let hiddenDeliveries = 0;
      for (let batch = 4; batch < 7; batch++) {
        hiddenDeliveries += await batchOfFixes(batch);
        await page.waitForTimeout(1000);
      }
      const hidden = await metrics();
      await visibility(false);
      // The fixture returns an empty authorized snapshot after every rider stops.
      await page.waitForFunction(() => !document.querySelector('.gmaps-rider-wrapper') &&
        window.fixtureStream?.onmessage && !window.fixtureStream.closed, null, { timeout: 5000 });
      const delta = (finish, begin) => Math.round((finish - begin) * 10000) / 10;
      workload = {
        format: tuples ? 'tuples' : 'compact',
        visibleTaskMs: delta(active.TaskDuration, start.TaskDuration),
        visibleScriptMs: delta(active.ScriptDuration, start.ScriptDuration),
        retainedJSBytes: heap.JSHeapUsedSize, nodes: heap.Nodes,
        hiddenTaskMs: delta(hidden.TaskDuration, background.TaskDuration),
        hiddenScriptMs: delta(hidden.ScriptDuration, background.ScriptDuration),
        hiddenDeliveries, resumeSnapshots: snapshots - previous,
      };
      if (workload.resumeSnapshots !== 1) process.exitCode = 1;
    }
  } else await page.waitForTimeout(Math.max(0, 5000 - readyMs));
  const end = await metrics();
  const total = filter => [...files].reduce((sum, [name, bytes]) => sum + (filter.test(name) ? bytes : 0), 0);
  const result = {
    route, gzipBytes: total(/./), mapVendorGzipBytes: total(/\/vendor-map-/), readyMs,
    taskMs: Math.round((end.TaskDuration - initial.TaskDuration) * 1000),
    heapBytes: end.JSHeapUsedSize, errors, peerFrames, workload,
  };
  await page.close();
  return result;
};

try {
  console.log(JSON.stringify({ node: process.version, chromium: browser.version() }));
  for (const route of (live || process.argv.includes('--peers') ? ['/maps/fixture'] : ['/', '/rides', '/maps'])) {
    const result = await measure(route);
    console.log(JSON.stringify(result));
    // Before route splitting, the map vendor was loaded even on the homepage.
    const expectMap = process.argv.includes('--baseline') || route.startsWith('/maps');
    if (result.errors.length || expectMap !== Boolean(result.mapVendorGzipBytes)) process.exitCode = 1;
    if (result.peerFrames && (!result.peerFrames.absolute || result.peerFrames.markers !== 99 || result.peerFrames.sampleCount !== 396)) process.exitCode = 1;
  }
} finally {
  await browser.close();
}

// Node 22+. See tests/load/README.adoc. Credentials are read only from stdin.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * fraction) - 1] * 10) / 10;
}

async function waitFor(ready, timeoutMs, label) {
  const deadline = performance.now() + timeoutMs;
  while (!ready()) {
    if (performance.now() >= deadline) throw new Error(label);
    await sleep(20);
  }
}

async function run(config, fixture) {
  const { riders, ride_id: ride } = fixture;
  if (!ride || !Array.isArray(riders) || riders.length < 2 ||
      riders.some(r => !r.user_id || !r.token) || new Set(riders.map(r => r.user_id)).size !== riders.length) {
    throw new Error('provide at least two distinct synthetic ride members on stdin');
  }
  const control = new AbortController();
  // Retain the older, deliberately slower reconnect profile as a regression
  // control. Load the actual browser policy only for the web comparison.
  const webDelay = config.webReconnect ?
    (await import('../../frontend/src/lib/trackingStream.js')).trackingReconnectDelay : null;
  const viewers = riders.map(() => ({ connected: false, outages: [], connectErrors: 0 }));
  const fixes = new Map();
  const streamUrl = new URL('/ws/tracking', config.origin);
  streamUrl.searchParams.set('ride_id', ride);
  const snapshotUrl = new URL('/api/v1/ws/locations', config.origin);
  snapshotUrl.searchParams.set('ride_id', ride);
  const sendUrl = new URL('/api/v1/ws/broadcast', config.origin);
  const key = (user, timestamp) => JSON.stringify([user, Date.parse(timestamp)]);

  async function listen(rider, index) {
    const viewer = viewers[index];
    let reconnect = false;
    let delay = 1000;
    let failures = 0;
    while (!control.signal.aborted) {
      try {
        if (reconnect) {
          await sleep(webDelay ? webDelay(failures++) : delay + Math.floor(Math.random() * 500),
            undefined, { signal: control.signal });
          if (control.signal.aborted) return;
          // The web client's preflight checks access before it reopens EventSource.
          // Its snapshot is deliberately excluded from the stream delivery count.
          const snapshot = await fetch(snapshotUrl, { headers: { Authorization: 'Bearer ' + rider.token },
            redirect: 'error', signal: AbortSignal.any([control.signal, AbortSignal.timeout(webDelay ? 2000 : 5000)]) });
          if (!snapshot.ok) {
            await snapshot.body?.cancel();
            delay = Math.min(30000, delay * 2);
            throw new Error('snapshot unavailable');
          }
          await snapshot.arrayBuffer();
        }
        const transport = streamUrl.protocol === 'https:' ? https : http;
        const response = await new Promise((resolve, reject) => {
          viewer.request = transport.get(streamUrl, { agent: false,
            headers: { Authorization: 'Bearer ' + rider.token, Accept: 'text/event-stream' },
          }, resolve);
          viewer.request.once('error', reject);
        });
        if (response.statusCode !== 200 || !response.headers['content-type']?.startsWith('text/event-stream')) {
          response.destroy();
          throw new Error('stream unavailable');
        }
        viewer.connected = true;
        delay = 1000;
        const outage = viewer.outages.at(-1);
        if (outage && !outage.reopened) outage.reopened = performance.now();
        let pending = '';
        const decoder = new TextDecoder();
        for await (const chunk of response) {
          pending += decoder.decode(chunk, { stream: true });
          let newline;
          while ((newline = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, newline);
            pending = pending.slice(newline + 1);
            if (!line.startsWith('data:')) continue;
            const message = JSON.parse(line.slice(5));
            failures = 0;
            if (message.ride_id !== ride || message.user_id === rider.user_id) continue;
            const fix = fixes.get(key(message.user_id, message.timestamp));
            if (!fix || fix.viewers.has(index)) continue;
            const now = performance.now();
            fix.viewers.add(index);
            fix.batch.latencies.push(now - fix.sent);
            if (outage && !outage.fresh && fix.sent >= outage.start) outage.fresh = now;
          }
        }
      } catch {
        if (!control.signal.aborted && !viewer.connected) viewer.connectErrors++;
      } finally {
        if (!control.signal.aborted && viewer.connected) viewer.outages.push({ start: performance.now() });
        viewer.connected = false;
      }
      reconnect = true;
    }
  }

  async function upload(rider, timestamp, batch) {
    const retryDelays = config.singleAttempt ? [] : [300, 600];
    const deadline = AbortSignal.timeout(5000);
    const body = JSON.stringify({ ride_id: ride, latitude: 0, longitude: 0, speed_kmh: 0, heading: 0, timestamp });
    const headers = { Authorization: 'Bearer ' + rider.token, 'Content-Type': 'application/json',
      'Idempotency-Key': 'position-' + ride + '-' + timestamp };
    for (let attempt = 0; ; attempt++) {
      let transient = false;
      try {
        const response = await fetch(sendUrl, {
          method: 'POST', redirect: 'error', signal: deadline,
          headers, body,
        });
        if (response.ok && (await response.json()).status === 'broadcasted') return true;
        transient = [502, 503, 504].includes(response.status);
        await response.body?.cancel().catch(() => {});
      } catch (error) { transient = error instanceof TypeError; }
      if (attempt === 0) batch.firstErrors++;
      if (!transient || attempt >= retryDelays.length || deadline.aborted) return false;
      try { await sleep(retryDelays[attempt], undefined, { signal: deadline }); }
      catch { return false; }
      batch.retries++;
    }
  }

  async function measure(label, recovered) {
    const phaseStart = performance.now();
    const batch = { latencies: [], attempted: 0, firstErrors: 0, retries: 0, writeErrors: 0 };
    let latest = [];
    for (let round = 0; recovered ? performance.now() - phaseStart < config.timeout : round < config.rounds; round++) {
      const start = performance.now();
      latest = [];
      await Promise.all(riders.map(async rider => {
        // An ISO timestamp survives the JSON round trip even if Go strips trailing zeroes.
        // A small offset also avoids a same-host fix being clamped to the server clock.
        const timestamp = new Date(Date.now() - 1000).toISOString();
        const fix = { batch, viewers: new Set(), sent: performance.now() };
        latest.push(fix);
        fixes.set(key(rider.user_id, timestamp), fix);
        batch.attempted++;
        if (!await upload(rider, timestamp, batch)) batch.writeErrors++;
      }));
      if (recovered?.()) break;
      if (recovered || round + 1 < config.rounds) await sleep(Math.max(0, config.interval - (performance.now() - start)));
    }
    const expected = batch.attempted * (riders.length - 1);
    await waitFor(() => batch.latencies.length === expected, config.drain, 'delivery drain').catch(() => {});
    fixes.clear(); // Late or replayed fixes from an earlier phase cannot count twice.
    const latestMissed = latest.reduce((sum, fix) => sum + riders.length - 1 - fix.viewers.size, 0);
    const result = { phase: label, elapsed_ms: Math.round(performance.now() - phaseStart),
      uploads: batch.attempted, first_attempt_errors: batch.firstErrors, retries: batch.retries,
      upload_errors: batch.writeErrors, latest_missed: latestMissed,
      expected, received: batch.latencies.length, missed: expected - batch.latencies.length,
      p95_ms: percentile(batch.latencies, 0.95) };
    console.log(JSON.stringify(result));
    if (recovered) {
      if (!recovered()) throw new Error('no broken stream reconnected within the deadline');
      return !batch.writeErrors && !latestMissed && 100 * result.missed / expected <= config.maxCutoverLoss;
    }
    return !batch.writeErrors && !result.missed && result.p95_ms !== null && result.p95_ms <= config.maxP95;
  }

  const listeners = riders.map(listen);
  try {
    const allConnected = () => viewers.every(v => v.connected);
    await waitFor(allConnected, config.timeout, 'some viewers failed to connect');
    let passed = await measure('baseline');
    if (viewers.some(v => v.outages.length || v.connectErrors)) passed = false;
    if (config.recovery) {
      const counts = viewers.map(v => v.outages.length);
      console.log(JSON.stringify({ phase: 'awaiting_instance_restart' }));
      if (config.faultReadyFile) {
        await waitFor(() => fs.existsSync(config.faultReadyFile), config.timeout, 'fixture did not arm');
      }
      const interruptions = () => viewers.flatMap((v, i) => v.outages.slice(counts[i]));
      const recovered = () => {
        const broken = interruptions();
        return allConnected() && broken.length > 0 && broken.every(o => o.fresh);
      };
      passed = (await measure('during_restart', recovered)) && passed;
      passed = (await measure('after_reconnect')) && passed;
      const outages = interruptions();
      const complete = outages.filter(o => o.reopened && o.fresh);
      const fresh = complete.map(o => o.fresh - o.start);
      console.log(JSON.stringify({ phase: 'recovery', stream_interruptions: outages.length,
        failed_reconnect_attempts: viewers.reduce((s, v) => s + v.connectErrors, 0),
        streams_with_fresh_fix: complete.length, reconnect_p95_ms: percentile(complete.map(o => o.reopened - o.start), 0.95),
        fresh_fix_max_ms: percentile(fresh, 1) }));
      passed &&= complete.length === outages.length && fresh.every(ms => ms <= config.timeout);
    }
    return passed;
  } finally {
    control.abort();
    for (const viewer of viewers) viewer.request?.destroy();
    await Promise.all(listeners);
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    origin: { type: 'string' }, rounds: { type: 'string', default: '10' },
    'interval-ms': { type: 'string', default: '1000' }, 'timeout-ms': { type: 'string', default: '30000' },
    'drain-ms': { type: 'string', default: '3000' }, 'max-p95-ms': { type: 'string', default: '1000' },
    'expect-reconnect': { type: 'boolean' }, 'single-attempt': { type: 'boolean' },
    'web-reconnect': { type: 'boolean' },
    'max-cutover-loss-pct': { type: 'string', default: '50' }, 'fault-ready-file': { type: 'string' },
  } });
  const origin = new URL(values.origin);
  if (origin.href !== origin.origin + '/' || origin.protocol !== 'https:' &&
      !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname))) {
    throw new Error('provide an HTTPS origin or loopback HTTP origin');
  }
  const positive = name => {
    const n = Number(values[name]);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('invalid ' + name);
    return n;
  };
  const maxCutoverLoss = Number(values['max-cutover-loss-pct']);
  if (!Number.isFinite(maxCutoverLoss) || maxCutoverLoss < 0 || maxCutoverLoss > 100) throw new Error('invalid cutover loss budget');
  const config = { origin, maxCutoverLoss, faultReadyFile: values['fault-ready-file'], rounds: positive('rounds'), interval: positive('interval-ms'),
    timeout: positive('timeout-ms'), drain: positive('drain-ms'), maxP95: positive('max-p95-ms'),
    recovery: values['expect-reconnect'], singleAttempt: values['single-attempt'], webReconnect: values['web-reconnect'] };
  let fixture;
  try { fixture = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { throw new Error('invalid fixture JSON'); }
  console.log(JSON.stringify({ phase: 'workload', riders: fixture?.riders?.length, rounds_per_phase: config.rounds,
    interval_ms: config.interval, max_p95_ms: config.maxP95, max_cutover_loss_pct: config.maxCutoverLoss,
    max_upload_attempts: config.singleAttempt ? 1 : 3, reconnect: config.webReconnect ? 'web' : 'legacy', node: process.version }));
  if (!await run(config, fixture)) process.exitCode = 1;
}

main().catch(error => {
  // Never echo parser errors, URLs, headers, response bodies or fixture JSON.
  const safe = ['some viewers failed to connect', 'no broken stream reconnected within the deadline',
    'provide at least two distinct synthetic ride members on stdin', 'provide an HTTPS origin or loopback HTTP origin'];
  console.error(safe.includes(error.message) ? error.message : 'Invalid workload configuration or stream failure');
  process.exitCode = 1;
});

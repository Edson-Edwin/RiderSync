// Node 22. Run against a disposable local ride with active, consenting senders.
// Supply TRACKING_RIDE_ID, TRACKING_TOKEN and TRACKING_SENDER_ID in the environment.
// The fixture rider must be sharing and have published a fresh synthetic position.

async function receive(origin, ride, sender, token, deadlineMs) {
  const url = new URL('/ws/tracking', origin);
  url.searchParams.set('ride_id', ride);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  const start = performance.now();
  try {
    const stream = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal });
    if (stream.status !== 200 || !stream.headers.get('content-type')?.includes('text/event-stream')) {
      throw new Error('Gateway did not establish an authorized SSE stream');
    }
    const decoder = new TextDecoder();
    let pending = '';
    for await (const chunk of stream.body) {
      pending += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end).trimEnd();
        pending = pending.slice(end + 1);
        if (!line.startsWith('data:')) continue;
        const update = JSON.parse(line.slice(5));
        if (update.ride_id !== ride) throw new Error('Unexpected ride in stream');
        if (update.user_id === sender && !update.offline && update.speed_kmh >= 0 &&
            Number.isFinite(update.latitude) && Number.isFinite(update.longitude)) return performance.now() - start;
      }
    }
    throw new Error('Stream ended before delivering a position');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function main() {
  const origin = new URL(process.env.GATEWAY_ORIGIN || 'http://127.0.0.1:8001');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) throw new Error('Use a local disposable gateway');
  const { TRACKING_RIDE_ID: ride, TRACKING_TOKEN: token, TRACKING_SENDER_ID: sender } = process.env;
  if (!ride || !token || !sender) throw new Error('Provide the fixture ride, viewer token and sharing sender ID');
  const clients = Number(process.env.TRACKING_CLIENTS || 2);
  const deadline = Number(process.env.TRACKING_DEADLINE_MS || 5000);
  if (!Number.isInteger(clients) || clients < 1 || clients > 16 || !Number.isFinite(deadline) || deadline <= 0) {
    throw new Error('Invalid client count or deadline');
  }
  const results = await Promise.all(Array.from({ length: clients }, async () => {
    await receive(origin, ride, sender, token, deadline);
    return receive(origin, ride, sender, token, deadline);
  }));
  const p95 = results.sort((a, b) => a - b)[Math.ceil(results.length * .95) - 1];
  console.log('Delivered %d authorized positions across initial connections and reconnects. Reconnect p95 %d ms.', 2 * clients, Math.round(p95));
  if (p95 > deadline) throw new Error('Reconnect deadline exceeded');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

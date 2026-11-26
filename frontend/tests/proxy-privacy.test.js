import http from 'node:http';
import { once } from 'node:events';
import { createServer } from 'vite';
import { expect, it, vi } from 'vitest';

it('keeps request paths and query values out of logs when the upstream drops a connection', async () => {
  const upstream = http.createServer(req => req.socket.destroy());
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  let server;
  try {
    const target = `http://127.0.0.1:${upstream.address().port}`;
    vi.stubEnv('VITE_API_PROXY_TARGET', target);
    server = await createServer({
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const path of ['/ws/tracking?token=test-session&ride_id=test-ride', '/api/links/test-invitation']) {
      const [response] = await once(http.get(origin + path), 'response');
      response.resume();
      expect(response.statusCode).toBe(502);
    }
    const log = output.mock.calls.flat().join('\n');
    expect(log).toContain('proxy');
    expect(log).not.toMatch(/test-session|test-ride|test-invitation/);
  } finally {
    await server?.close();
    upstream.close();
    vi.unstubAllEnvs();
    output.mockRestore();
  }
});

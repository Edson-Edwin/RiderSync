import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
let apiFetch, setAuthToken, AuthAPI;

describe('apiFetch base logic', () => {
  beforeEach(async () => {
    vi.stubEnv('VITE_API_URL', '');
    vi.resetModules();
    ({ apiFetch, setAuthToken, AuthAPI } = await import('../api'));
    setAuthToken(null, null);
    global.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setAuthToken(null, null);
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('injects authorization header if token exists', async () => {
    setAuthToken('mock-token');
    global.fetch.mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: true })
    });

    const res = await apiFetch('/test');
    
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const fetchArgs = global.fetch.mock.calls[0];
    expect(fetchArgs[0]).toBe('/api/v1/test');
    expect(fetchArgs[1].headers).toHaveProperty('Authorization', 'Bearer mock-token');
    expect(res.success).toBe(true);
  });

  it('discards a pending write after an account switch without retrying it', async () => {
    setAuthToken('rider-a', 'refresh-a');
    let finish;
    fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const write = apiFetch('/rides', {method: 'POST', body: '{}'});
    setAuthToken('rider-b', 'refresh-b');
    finish(new Response('', {status: 401}));
    await expect(write).rejects.toMatchObject({name: 'AbortError'});
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['replace','remove'])('fences a pending write when a legacy tab performs %s', async action => {
    setAuthToken('rider-a','refresh-a');
    let finish;
    fetch.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const write = apiFetch('/rides', {method:'POST',body:'{}'});
    if (action === 'replace') localStorage.setItem('ridersync_token','rider-b');
    else localStorage.removeItem('ridersync_token');
    // The fetch may settle before the browser delivers the storage event.
    finish(new Response('', {status:401}));
    await expect(write).rejects.toMatchObject({name:'AbortError'});
    expect(fetch).toHaveBeenCalledTimes(1);
    // An old tab may not have overwritten or removed its refresh key yet.
    await expect(AuthAPI.refresh()).rejects.toMatchObject({status:401});
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps pending work for the same subject when a legacy tab refreshes', async () => {
    const token = issued => 'fixture.'+btoa(JSON.stringify({sub:'same',role:'USER',iat:issued}))+'.sig';
    setAuthToken(token(1),'refresh-a');
    let finish;
    fetch.mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}))
      .mockResolvedValueOnce(new Response('{"ok":true}',{headers:{'Content-Type':'application/json'}}));
    const write = apiFetch('/rides', {method:'POST',body:'{}'});
    localStorage.setItem('ridersync_token',token(2));
    localStorage.setItem('ridersync_refresh_token','renewed');
    window.dispatchEvent(new StorageEvent('storage',{key:'ridersync_token'}));
    finish(new Response('',{status:401}));
    await expect(write).resolves.toEqual({ok:true});
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer '+token(2));
  });

  it('clears the old refresh credential when the new session has only an access token', async () => {
    setAuthToken('rider-a', 'refresh-a');
    setAuthToken('rider-b');
    await expect(AuthAPI.refresh()).rejects.toMatchObject({status:401});
    expect(fetch).not.toHaveBeenCalled();
  });

  it('throws an error with message from JSON on 400 Bad Request', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ message: 'Invalid payload' })
    });

    await expect(apiFetch('/test')).rejects.toThrow('Invalid payload');
  });

  it('retains field-specific event validation errors', async () => {
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ field: 'end_at', error: 'End must follow start.' }),
      { status: 422, headers: { 'content-type': 'application/json' } }));
    await expect(apiFetch('/events/club', { method: 'PATCH' })).rejects.toMatchObject({
      status: 422, field: 'end_at', message: 'End must follow start.',
    });
  });

  it('retries transient 502 errors', async () => {
    // Fail first two times with 502, succeed on third
    global.fetch
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ data: 'success' })
      });

    // We reduce delayMs to 10 for the test to avoid waiting
    const res = await apiFetch('/test', {}, 2, 10);
    
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(res.data).toBe('success');
  });

  it('preserves the realtime service validation reason from plain text', async () => {
    fetch.mockResolvedValueOnce(new Response('future location timestamp\n', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } }));
    await expect(apiFetch('/ws/broadcast', { method: 'POST', body: '{}' })).rejects.toMatchObject({ status: 400, message: 'future location timestamp' });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('attempts to refresh token on 401 Unauthorized', async () => {
    setAuthToken('expired-token');
    
    // First call returns 401
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      headers: new Headers()
    });

    // Mock the refresh function
    vi.spyOn(AuthAPI, 'refresh').mockResolvedValueOnce('new-refreshed-token');

    // Second call (retry after refresh) returns success
    global.fetch.mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ data: 'refreshed-success' })
    });

    const res = await apiFetch('/test', {}, 2, 10);

    expect(AuthAPI.refresh).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(res.data).toBe('refreshed-success');
    
    // Verify second fetch used new token? In the current apiFetch code, it pulls from getAuthToken() again.
    // Our test AuthAPI.refresh doesn't automatically call setAuthToken (the real one does).
    // So the mock should be fine as long as the apiFetch call retried.
  });
});

import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RidesAPI, setAuthToken } from '../api';
import CreateRideForm from '../components/rides/CreateRideForm';

const signIn = sub => setAuthToken('test.' + btoa(JSON.stringify({ sub })) + '.test');
const payload = { title: 'Sunday', departure_mode: 'IMMEDIATE', waypoints: [] };
const receipt = id => new Response(JSON.stringify({ id }), { headers: { 'Content-Type': 'application/json' } });

beforeEach(() => { localStorage.clear(); signIn('first'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setAuthToken(null, null); });

it('recovers the committed ride from a reopened planner with the original account, key and body', async () => {
  const rows = new Map();
  let drop = true;
  const fetch = vi.fn(async (_url, request) => {
    const key = request.headers['Idempotency-Key'];
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    if (!rows.has(key)) rows.set(key, 'ride-' + (rows.size + 1));
    if (drop) { drop = false; throw TypeError('connection lost'); }
    return receipt(rows.get(key));
  });
  vi.stubGlobal('fetch', fetch);
  await expect(RidesAPI.create(payload)).rejects.toThrow();
  const { key } = RidesAPI.pendingPublication();
  signIn('second');
  expect(RidesAPI.pendingPublication()).toBeNull();
  await expect(RidesAPI.retryPublication(key)).rejects.toThrow();
  signIn('first');
  await expect(RidesAPI.create({ title: 'Changed' })).rejects.toThrow('different ride');
  expect(fetch).toHaveBeenCalledTimes(1);

  const opened = vi.fn();
  render(<CreateRideForm onRideCreated={opened} />);
  fireEvent.click(screen.getByRole('button', { name: 'Retry previous publication' }));
  await waitFor(() => expect(opened).toHaveBeenCalledWith({ id: 'ride-1' }));
  expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
  expect(rows.size).toBe(1);
  expect(RidesAPI.pendingPublication()).toBeNull();
  await expect(RidesAPI.create(payload)).resolves.toEqual({ id: 'ride-2' });
  expect(rows.size).toBe(2);
});

it('preserves an ambiguous response until its matching intent is explicitly dismissed', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => receipt('')));
  await expect(RidesAPI.create(payload)).rejects.toThrow('Could not confirm');
  const { key } = RidesAPI.pendingPublication();
  RidesAPI.dismissPublication('another-key');
  expect(RidesAPI.pendingPublication().key).toBe(key);
  RidesAPI.dismissPublication(key);
  expect(RidesAPI.pendingPublication()).toBeNull();
});

it('allows a corrected request after definitive validation failure', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 422, headers: { 'Content-Type': 'application/json' } }))
    .mockResolvedValueOnce(receipt('updated'));
  vi.stubGlobal('fetch', fetch);
  await expect(RidesAPI.create(payload)).rejects.toMatchObject({ status: 422 });
  expect(RidesAPI.pendingPublication()).toBeNull();
  await expect(RidesAPI.create({ ...payload, title: 'Corrected' })).resolves.toEqual({ id: 'updated' });
  expect(fetch.mock.calls[0][1].headers['Idempotency-Key']).not.toBe(fetch.mock.calls[1][1].headers['Idempotency-Key']);
});

it('removes private offline records on explicit logout while preserving preferences', async () => {
  localStorage.setItem('ridersync.offline-pack.v1.first.ride', 'contact-selection');
  localStorage.setItem('ridersync:unsaved-draft:/api/v1/rides:first:publication', 'draft');
  sessionStorage.setItem('sos-pending:first', 'contact-selection');
  sessionStorage.setItem('ridersync:ride-draft:first:ride', 'stops');
  localStorage.setItem('ridersync_rental_view', 'list');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(TypeError('offline')));
  await expect(RidesAPI.create(payload)).rejects.toThrow();
  expect(RidesAPI.pendingPublication()).not.toBeNull();
  setAuthToken(null, null);
  expect(localStorage.getItem('ridersync.offline-pack.v1.first.ride')).toBeNull();
  expect(localStorage.getItem('ridersync:unsaved-draft:/api/v1/rides:first:publication')).toBeNull();
  expect(sessionStorage.getItem('sos-pending:first')).toBeNull();
  expect(sessionStorage.getItem('ridersync:ride-draft:first:ride')).toBeNull();
  expect(localStorage.getItem('ridersync_rental_view')).toBe('list');
  signIn('first');
  expect(RidesAPI.pendingPublication()).toBeNull();
});

it('discards a publication waiting for a browser lock when the rider logs out', async () => {
  let release;
  const original = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_scope, reserve) => new Promise(resolve => { release = resolve; }).then(reserve),
  } });
  try {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const pending = RidesAPI.create(payload);
    setAuthToken(null, null);
    release();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(Object.keys(localStorage).filter(key => key.startsWith('ridersync:ride-publication:'))).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(navigator, 'locks', original);
    else delete navigator.locks;
  }
});

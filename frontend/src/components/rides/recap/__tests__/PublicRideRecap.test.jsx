import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PublicRideRecap from '../PublicRideRecap';
import { recapApi } from '../recapApi';

const token = '5562ab90-897b-4ba8-abe3-dcd6fdfa13f4';
const second = '21a319c2-f3da-45f7-9632-3218fe91bc37';
const preview = { planned_km: 54, planned_stops: 4, photos: [], owner: 'Hidden rider', latitude: 14, address: 'House 51' };
const response = data => ({ ok: true, json: async () => data });

beforeEach(() => { window.history.replaceState({}, '', '/recap#' + token); vi.stubGlobal('fetch', vi.fn()); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

it('reads the token in an anonymous no-store POST; renders only consented public fields', async () => {
  fetch.mockResolvedValue(response(preview));
  render(<PublicRideRecap />);
  expect(await screen.findByText('Planned route · 54 km')).toBeVisible();
  expect(screen.getByText('Planned stops · 4')).toBeVisible();
  expect(screen.queryByText(/Hidden rider|House 51/)).toBeNull();
  const [url, options] = fetch.mock.calls[0];
  expect(url).toMatch(/\/rides\/shared-recap$/);
  expect(url).not.toContain(token);
  expect(options).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', body: JSON.stringify({ token }) });
  expect(options.headers.Authorization).toBeUndefined();
});

it('removes a previously loaded preview when sharing has been revoked', async () => {
  fetch.mockResolvedValueOnce(response(preview)).mockResolvedValueOnce({ ok: false, status: 404 });
  render(<PublicRideRecap />);
  await screen.findByText('Planned route · 54 km');
  fireEvent.click(screen.getByRole('button', { name: 'Check sharing again' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('This recap link is unavailable.');
  expect(screen.queryByText('Planned stops · 4')).toBeNull();
});

it('does not display a late response after switching to a different token', async () => {
  let resolve;
  fetch.mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValueOnce(response({ planned_km: null, planned_stops: 2, photos: [] }));
  render(<PublicRideRecap />);
  act(() => {
    window.history.replaceState({}, '', '/recap#' + second);
    window.dispatchEvent(new Event('hashchange'));
  });
  await screen.findByText('Planned stops · 2');
  await act(async () => resolve(response(preview)));
  expect(screen.queryByText('Planned route · 54 km')).toBeNull();
  expect(screen.getByText('Planned stops · 2')).toBeVisible();
});

it('rejects malformed tokens before any network request', async () => {
  window.history.replaceState({}, '', '/recap#invalid');
  render(<PublicRideRecap />);
  expect(screen.getByRole('alert')).toHaveTextContent('This recap link is incomplete.');
  await expect(recapApi.shared('invalid')).rejects.toThrow(/incomplete/);
  expect(fetch).not.toHaveBeenCalled();
});

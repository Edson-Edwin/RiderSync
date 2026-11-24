import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { disableDevicePush, enableDevicePush, pushBinding } from './rideUpdatePush';
import workerSource from '../../public/ride-update-sw.js?raw';

vi.mock('../api', () => ({ getAuthToken: () => 'test-access', apiFetch: vi.fn() }));
const config = { available: true, firebase: { appId: 'app-test', projectId: 'test-project', messagingSenderId: 'test' }, vapid_key: 'test-public-key' };
const remote = vi.fn(), requestPermission = vi.fn(), getToken = vi.fn(), unregister = vi.fn(), unsubscribe = vi.fn();
let sw, cache, markers, notifications, sdk, original;
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear();
  original = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  markers = new Map(); notifications = [];
  cache = { put: vi.fn((k,v) => markers.set(k,v)), match: vi.fn(k => markers.get(k)), delete: vi.fn(k => markers.delete(k)) };
  const registration = { active: { state: 'activated' }, getNotifications: async () => notifications,
    pushManager: { getSubscription: async () => ({ unsubscribe }) }, unregister };
  sw = { register: vi.fn(async (_url, options) => ({ ...registration, scope: options.scope })), getRegistration: vi.fn(async scope => ({ ...registration, scope })) };
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true });
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('Notification', { permission: 'default', requestPermission });
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('caches', { open: async () => cache });
  vi.stubGlobal('fetch', remote);
  remote.mockResolvedValue({ ok: true, status: 204 });
  requestPermission.mockImplementation(async () => { Notification.permission = 'granted'; return 'granted'; });
  getToken.mockResolvedValue('fake-fcm-token');
  sdk = vi.fn(async () => [{ getApps: () => [], initializeApp: vi.fn() }, { isSupported: async () => true, getMessaging: vi.fn(), getToken }]);
});
afterEach(() => {
  vi.unstubAllGlobals(); localStorage.clear();
  if (original) Object.defineProperty(navigator, 'serviceWorker', original); else delete navigator.serviceWorker;
});
it('does not subscribe or request permission on an unconsented session or when push is unavailable', async () => {
  await enableDevicePush('alice',config,false,sdk);
  await expect(enableDevicePush('alice',{ available: false },true,sdk)).rejects.toThrow('unavailable');
  expect(requestPermission).not.toHaveBeenCalled(); expect(sdk).not.toHaveBeenCalled();
  expect(remote).not.toHaveBeenCalled(); expect(sw.register).not.toHaveBeenCalled();
});
it('asks on an explicit gesture, binds a scoped worker, and removes browser and account state on opt-out', async () => {
  await enableDevicePush('alice',config,true,sdk);
  const item = pushBinding();
  expect(item).toMatchObject({ userId: 'alice', enabled: true });
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(remote).toHaveBeenCalledWith(expect.stringContaining('/devices/' + item.id),
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ token: 'fake-fcm-token' }) }));
  expect(sw.register).toHaveBeenCalledWith('/ride-update-sw.js', expect.objectContaining({ scope: expect.stringContaining(item.id) }));
  expect(markers.size).toBe(1);
  await enableDevicePush('bob',config,false,sdk);
  expect(remote).toHaveBeenCalledTimes(1);
  const close = vi.fn(); notifications.push({ close });
  await disableDevicePush('test-access');
  expect(markers.size).toBe(0); expect(close).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce(); expect(unregister).toHaveBeenCalledOnce();
  expect(remote).toHaveBeenLastCalledWith(expect.stringContaining('/devices/' + item.id), expect.objectContaining({ method: 'DELETE' }));
  expect(pushBinding()).toBeNull();
});
it('keeps a retryable removal when the server is unreachable and hides notifications locally', async () => {
  await enableDevicePush('alice',config,true,sdk);
  remote.mockRejectedValueOnce(Error('offline'));
  await expect(disableDevicePush('test-access')).rejects.toThrow('unconfirmed');
  expect(markers.size).toBe(0);
  expect(pushBinding()).toMatchObject({ enabled: false, removing: true });
  await disableDevicePush('test-access');
  expect(pushBinding()).toBeNull();
});

it('shows one generic data-only notification and opens only the validated same-origin ride after an explicit click', async () => {
  const handlers = {}, show = vi.fn(), open = vi.fn();
  const scope = 'https://ridersync.test/ride-update-push/b/';
  const self = { registration: { scope, showNotification: show }, location: { origin: 'https://ridersync.test' },
    addEventListener: (name, handler) => { handlers[name] = handler; } };
  const clients = { matchAll: async () => [], openWindow: open };
  // Execute this repository's standalone service-worker entry in a synthetic worker scope.
  new Function('self','clients','caches', workerSource)(self, clients, { open: async () => cache });
  async function dispatch(name, event) {
    let done;
    handlers[name]({ ...event, waitUntil: work => { done = work; } });
    await done;
  }
  const ride = 'a2af7de1-b363-4eb6-998a-53d09e89a813';
  const push = id => ({ data: { json: () => ({ data: { ride_id: id, version: '2', title: 'Private itinerary' } }) } });
  await dispatch('push',push(ride)); expect(show).not.toHaveBeenCalled();
  markers.set(scope + 'enabled',true);
  await dispatch('push',push('https://other.test/')); expect(show).not.toHaveBeenCalled();
  await dispatch('push',push(ride)); expect(show).toHaveBeenCalledOnce();
  const [title, options] = show.mock.calls[0];
  expect(title + options.body).not.toMatch(/Private itinerary|a2af7de1/);
  expect(open).not.toHaveBeenCalled();
  const notification = { data: options.data, close: vi.fn() };
  await dispatch('notificationclick',{ notification });
  expect(open).toHaveBeenCalledWith(`https://ridersync.test/rides/${ride}#ride-plan-updates`);
  markers.clear(); await dispatch('notificationclick',{ notification });
  expect(open).toHaveBeenCalledTimes(1);
});

it('cannot restore consent when another tab removes this installation during registration', async () => {
  let finish;
  getToken.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const attempt = enableDevicePush('alice', config, true, sdk);
  await vi.waitFor(() => expect(typeof finish).toBe('function'));
  localStorage.clear();
  finish('fake-after-sign-out'); await attempt;
  expect(remote).not.toHaveBeenCalled();
  expect(markers.size).toBe(0);
  expect(pushBinding()).toBeNull();
});

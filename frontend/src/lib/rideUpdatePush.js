import { v4 as uuid } from 'uuid';
import { apiFetch, getAuthToken } from '../api';
import { createApiRouter } from '../apiRouting';

const devices = '/rides/me/update-push/devices/';
const route = createApiRouter(import.meta.env);
const storageKey = 'ridersync:ride-update-device:' + route(devices).url;
const consentCache = 'ridersync-ride-update-consent-v1';
const scope = id => new URL(`/ride-update-push/${id}/`, location.origin).href;
const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
let generation = 0;

export function pushBinding() {
  try {
    const item = JSON.parse(localStorage.getItem(storageKey));
    return item?.userId && uuidPattern.test(item.id) ? item : null;
  } catch { return null; }
}
function store(item) {
  if (item) localStorage.setItem(storageKey, JSON.stringify(item));
  else localStorage.removeItem(storageKey);
  window.dispatchEvent(new Event('ridersync:push-binding'));
}
export function pushSupported() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window && 'caches' in window;
}
export function pushConfiguration(signal) {
  return apiFetch('/rides/me/update-push/config', { signal }, 0);
}
async function bindOnServer(item, credential, method, token) {
  if (!credential) throw Error('Sign in again to update device notifications.');
  const response = await fetch(route(devices + item.id).url, {
    method, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(7000),
    headers: { Authorization: `Bearer ${credential}`, ...(token ? { 'Content-Type': 'application/json' } : {}) },
    ...(token ? { body: JSON.stringify({ token }) } : {}),
  });
  if (!response.ok && !(method === 'DELETE' && response.status === 404)) throw Error('Device notification settings could not be confirmed.');
}
async function removeLocal(item) {
  const key = scope(item.id);
  const cache = await caches.open(consentCache);
  await cache.delete(key + 'enabled');
  const reg = await navigator.serviceWorker.getRegistration(key);
  if (reg?.scope !== key) return;
  const notifications = await reg.getNotifications();
  for (const notification of notifications) notification.close();
  try { const subscription = await reg.pushManager.getSubscription(); await subscription?.unsubscribe(); }
  finally { await reg.unregister(); }
}
export function cancelPendingPush() { ++generation; }
export async function disableDevicePush(credential = getAuthToken(), removeRemote = true) {
  ++generation;
  const item = pushBinding();
  if (!item) return;
  // Forget consent synchronously; never auto-rebind a signed-out or opted-out device.
  store({ ...item, enabled: false, removing: true });
  const results = await Promise.allSettled([removeLocal(item), ...(removeRemote ? [bindOnServer(item, credential, 'DELETE')] : [])]);
  if (results.some(r => r.status === 'rejected')) throw Error('Removal is unconfirmed. Retry turning off device alerts or block notifications in browser settings.');
  if (pushBinding()?.id === item.id) store(null);
}
async function activated(reg) {
  if (reg.active?.state === 'activated') return;
  const worker = reg.installing || reg.waiting || reg.active;
  if (!worker) throw Error('The notification worker is unavailable.');
  await new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timeout); worker.removeEventListener('statechange', change); };
    const change = () => {
      if (worker.state === 'activated') { stop(); resolve(); }
      else if (worker.state === 'redundant') { stop(); reject(Error('The notification worker could not start.')); }
    };
    const timeout = setTimeout(() => { stop(); reject(Error('The notification worker did not become ready.')); }, 12000);
    worker.addEventListener('statechange', change); change();
  });
}
async function loadPushSdk() {
  const sdkBase = 'https://www.gstatic.com/firebasejs/13.0.0/';
  return Promise.all([
    import(/* @vite-ignore */ sdkBase + 'firebase-app.js'),
    import(/* @vite-ignore */ sdkBase + 'firebase-messaging.js'),
  ]);
}
export async function enableDevicePush(userId, config, interactive, loadSdk = loadPushSdk) {
  if (!pushSupported() || !config?.available || !config.firebase || !config.vapid_key) throw Error('Device push is unavailable here.');
  const old = pushBinding();
  if (!interactive && (!old?.enabled || old.userId !== userId || Notification.permission !== 'granted')) return;
  const attempt = ++generation, credential = getAuthToken();
  if (!credential) throw Error('Sign in before enabling notifications.');
  const permission = interactive && Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') throw Error('Notification permission was not granted. Ride updates remain available in the app.');
  const bindingNow = pushBinding();
  if (attempt !== generation || getAuthToken() !== credential || bindingNow?.id !== old?.id || bindingNow?.removing) return;
  if (old && old.userId !== userId) await removeLocal(old);
  const item = old?.userId === userId ? old : { userId, id: uuid(), enabled: false };
  if (attempt !== generation) return;
  store(item);
  const stillConsented = () => {
    const bound = pushBinding();
    return attempt === generation && bound?.id === item.id && bound.userId === userId && !bound.removing;
  };
  try {
    const [appSdk, messagingSdk] = await loadSdk();
    if (!await messagingSdk.isSupported()) throw Error('This browser cannot receive device alerts.');
    if (!stillConsented()) return;
    const appName = 'ride-updates-' + config.firebase.appId;
    const app = appSdk.getApps().find(a => a.name === appName) || appSdk.initializeApp(config.firebase, appName);
    const reg = await navigator.serviceWorker.register('/ride-update-sw.js', { scope: scope(item.id), updateViaCache: 'none' });
    await activated(reg);
    const token = await messagingSdk.getToken(messagingSdk.getMessaging(app), { vapidKey: config.vapid_key, serviceWorkerRegistration: reg });
    if (!stillConsented()) { if (pushBinding()?.id !== item.id || pushBinding()?.removing) await removeLocal(item); return; }
    await bindOnServer(item, credential, 'PUT', token);
    if (!stillConsented()) {
      if (pushBinding()?.id !== item.id || pushBinding()?.removing) await Promise.allSettled([removeLocal(item), bindOnServer(item, credential, 'DELETE')]);
      return;
    }
    const cache = await caches.open(consentCache);
    const marker = scope(item.id) + 'enabled';
    await cache.put(marker, new Response('1'));
    if (!stillConsented()) { if (pushBinding()?.id !== item.id || pushBinding()?.removing) await cache.delete(marker); return; }
    store({ ...item, enabled: true });
  } catch {
    if (stillConsented() && !item.enabled) await disableDevicePush(credential).catch(() => {});
    throw Error('Could not confirm device notifications. Check your connection and retry.');
  }
}

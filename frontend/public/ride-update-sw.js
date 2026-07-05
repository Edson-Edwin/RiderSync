// Ride updates are sent as FCM data messages. This worker never fetches a ride or acknowledges it.
const consentCache = 'ridersync-ride-update-consent-v1';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const consentKey = self.registration.scope + 'enabled';
const optedIn = async () => Boolean(await (await caches.open(consentCache)).match(consentKey));

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    if (!await optedIn()) return;
    let data;
    try { data = event.data?.json()?.data; } catch { return; }
    const version = Number(data?.version);
    if (!uuid.test(data?.ride_id) || !Number.isSafeInteger(version) || version < 1) return;
    await self.registration.showNotification('RiderSync ride update', {
      body: 'Open RiderSync to review the latest ride plan.',
      tag: 'ride-update-' + data.ride_id + '-' + version, data: { ride: data.ride_id },
    });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const ride = event.notification.data?.ride;
    if (!uuid.test(ride) || !await optedIn()) return;
    const target = new URL('/rides/' + ride + '#ride-plan-updates', self.location.origin);
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find(w => w.url === target.href);
    if (open) await open.focus();
    else await clients.openWindow(target.href);
  })());
});

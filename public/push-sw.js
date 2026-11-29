/*
 * Vinctus push alerts. Registered by src/features/push/api/messaging.ts with scope /push/,
 * apart from the app's offline worker (sw.js). The server (functions/src/push.ts) sends only
 * data: { title, body, link, tag }.
 */

// Safari takes away the permission from sites that receive alerts without showing them.
const ALWAYS_SHOW =
  /AppleWebKit/.test(self.navigator.userAgent) &&
  !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS/.test(self.navigator.userAgent);

const isAppPath = (value) =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//');

function readAlert(event) {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const data = payload.data || {};
  const notification = payload.notification || {};
  return {
    title: data.title || notification.title || 'Vinctus',
    body: data.body || notification.body || '',
    link: isAppPath(data.link) ? data.link : '/',
    tag: typeof data.tag === 'string' && data.tag ? data.tag : undefined,
  };
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('push', (event) => {
  const alert = readAlert(event);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const focused = windows.find((client) => client.focused);
      if (focused && !ALWAYS_SHOW) {
        // Vinctus is in front: it refreshes the bell instead of popping up an alert.
        focused.postMessage({ type: 'vinctus:push', link: alert.link });
        return;
      }
      await self.registration.showNotification(alert.title, {
        body: alert.body,
        tag: alert.tag,
        renotify: Boolean(alert.tag),
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: { link: alert.link },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const link = isAppPath(data.link) ? data.link : '/';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        open.postMessage({ type: 'vinctus:open', link });
        return;
      }
      await self.clients.openWindow(new URL(link, self.location.origin).href);
    })(),
  );
});

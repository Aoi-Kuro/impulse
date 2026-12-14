// The old address's service worker, now only an off switch: browsers that
// used the site here still have the old one, which would go on showing the
// old site from its cache. This one replaces it, clears its caches, removes
// itself and reloads the open tabs, which then follow the redirect.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) await caches.delete(name);
  await self.registration.unregister();
  for (const tab of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    tab.navigate(tab.url).catch(() => {});
  }
})()));

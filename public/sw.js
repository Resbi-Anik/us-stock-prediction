/**
 * Shows the notifications the server sends (push.js), and opens the app when
 * one is pressed. It does nothing else: pages are not kept here, so nobody is
 * shown an old one.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch {
    /* a message without a text: the browser still wants one shown */
  }
  e.waitUntil(self.registration.showNotification(m.title || "Stock Radar", { body: m.body || "There is something new about your stocks.", tag: m.tag, icon: "/icon-192.png", badge: "/icon-192.png" }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => (open.length ? open[0].focus() : self.clients.openWindow("/")))
  );
});

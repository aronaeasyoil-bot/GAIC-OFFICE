/* GAIC Office : notifications. Le signal reçu est vide ; le texte est lu avec la session de l’appareil. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(clients.claim()));
self.addEventListener("push", e => e.waitUntil((async () => {
  const open = (await clients.matchAll({ type: "window" })).some(c => c.focused);
  let news = [];
  try { const r = await fetch("/api/news", { method: "POST", headers: { "x-gaic": "1", "content-type": "application/json" }, body: "{}" }); if (r.ok) news = (await r.json()).news; } catch (_) { }
  if (open) return;
  if (!news.length) news = [{ title: "GAIC Office", body: "Il y a du nouveau au bureau.", url: "/#inbox" }];
  await Promise.all(news.map(n => self.registration.showNotification(n.title, { body: n.body, icon: "/icon.png?v=2", tag: n.url, renotify: true, data: n.url })));
})()));
self.addEventListener("notificationclick", e => { e.notification.close(); e.waitUntil((async () => {
  const url = e.notification.data || "/", c = (await clients.matchAll({ type: "window" }))[0];
  if (c) { await c.focus(); c.postMessage({ go: url.split("#")[1] || "home" }); } else await clients.openWindow(url);
})()); });

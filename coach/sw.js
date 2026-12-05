// Offline cache for the Coach app. Scope is /coach/ only, so the rest of
// gbodmer.github.io is never touched. API calls always go to the network.
const CACHE = "coach-v12", RUNTIME = "coach-py-0.27.7";
const SHELL = ["./", "index.html", "style.css", "app.js", "worker.js", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("coach-") && k !== CACHE && k !== RUNTIME).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith("/coach/")) return;
  if (url.pathname.startsWith("/coach/py/")) {
    // the Python runtime never changes for a given version: cache first (it is ~13 MB)
    e.respondWith(caches.open(RUNTIME).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  // everything else: network first, fall back to cache (so updates arrive, offline still works)
  // "no-cache" = always check with the server first, so a new release is picked up at once
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => {
    const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});

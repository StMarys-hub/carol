const CACHE_NAME = "stmarys-carol-multiward-v88";
const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=88",
  "./supabase-config.js?v=88",
  "./optimizer.js?v=88",
  "./songbook.js?v=88",
  "./manglish.js?v=88",
  "./app.js?v=88",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isNav = event.request.mode === "navigate";
  const fetchReq = isNav ? new Request(event.request, { cache: "no-cache" }) : event.request;

  // Network-first with offline cache fallback; bypasses 10-min CDN max-age on HTML navigations
  event.respondWith(
    fetch(fetchReq)
      .then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          const cacheKey = isNav ? "./index.html" : event.request;
          caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, copy));
        }
        return response;
      })
      .catch(() =>
        isNav
          ? caches.match("./index.html")
          : caches.match(event.request)
      )
  );
});

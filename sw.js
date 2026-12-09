/**
 * Jaini Service Worker — lightweight caching for offline support and faster loads.
 *
 * Strategy:
 *   - Page navigations (HTML) → network-first, cached copy only when offline,
 *     so a deploy reaches users on their very first visit after it
 *   - App shell (CSS, JS, images) → cache-first with network update
 *   - API calls (/v1/verdict) → network-first with cached fallback
 *   - Everything else → network only
 *
 * Cache versioning: bump CACHE_NAME to force full purge of stale assets.
 */

// Bumped for the app-shell changes (new modules + markup). CACHE_API is
// deliberately NOT bumped: a wholesale purge would throw away every user's
// offline verdict history at once. Staleness is handled per-entry by the TTL
// below instead, which is both safer and more precise.
// v7: UNKNOWN is now a first-class rendered verdict (new src/confidence.js
// module, new markup in index.html, new styles). Every one of those is a cached
// app-shell asset, so returning users must be forced off v6 or they get the old
// JS against the new markup.
// v8: Article 9 consent gate. New modules (src/consent.js, src/consentBanner.js),
// changed app.js/auth.js/verdict.js, new index.html markup and consent CSS. auth.js
// now loads Firebase via dynamic import, so a stale v7 auth.js (static gstatic
// import at first paint) MUST be purged — returning users have to move off v7.
// v13: 2026-12 UX fixes (new src/manualhelp.js, lib/statuslabel.js; changed
// verdict/app/consent/profile modules, index.html and style.css). HTML is now
// network-first, and precache bypasses the HTTP cache ({cache: "reload"}) so a
// new worker can never precache a stale copy from the browser's HTTP cache.
// v14: answer-first result card (new src/verdictcopy.js; changed verdict,
// confidence, manualhelp modules, app.js, index.html markup and style.css).
// v15: one report path at a time (community.js), API messages for barcode
// typos (verdict.js) and submission conflicts (missing.js).
// v16: 2026-12-09 usability audit fixes. Mode captured once per lookup
// (verdict.js, alternatives.js, community.js), truthful evidence note
// (confidence.js, verdictcopy.js), consent asked at the first scan and no
// third-party loads before a tap (consentBanner.js, consent.js, app.js),
// rebuilt share image (lib/share.js), one history row per product
// (lib/history.js), new markup and styles, and new assets (logo-header.png,
// favicon.ico, square icons). Every changed module is a cached app-shell
// asset, so returning users must move off v15 or they run old JS against the
// new markup.
// v17: reload once when a new worker takes over (lib/sw-reload.js).
// v18: that reload returns to the link the visitor opened.
// v19: wrong-check-digit sentence matches the server and the app.
// v20: nouns for the ANIMAL_FAT and ANIMAL_DERIVED reasons.
// v21: alternatives open through the tracked click_url.
// v22: emailed sign-in links on iPhone are handed to the app (src/applink.js).
// v23: domain move to jaini.shallweai.com (canonical/og URLs, contact address,
// share-image footer). Same code paths; a purge keeps nobody on old markup.
// v26: phones fold the mode bar and the post-result check block (profile.js, app.js, style.css).
// v24/v25: visual redesign ("the label reader"): new style.css, self-hosted Manrope
// (assets/manrope-latin.woff2), new header/footer/page markup in every HTML page.
// logo-header.png is no longer shown anywhere, so it left the precache list.
const CACHE_NAME = "jaini-v26";
const CACHE_API = "jaini-api-v2";
const MAX_API_ENTRIES = 100;

// A verdict can be corrected by moderation at any time, and this is a dietary
// tool — serving a day-old cached verdict as if it were current is a
// correctness bug, not a performance win. Entries older than this (and entries
// with no recorded age, i.e. written by an earlier version of this worker) are
// dropped rather than served.
const API_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CACHED_AT_HEADER = "X-Jaini-Cached-At";

const APP_SHELL = [
  "/",
  "/index.html",
  "/style.css",
  "/app.js",
  "/lib/sw-reload.js",
  "/src/applink.js",
  "/auth.js",
  "/favorites.js",
  "/monetization.js",
  "/barcode.js",
  "/config/shared-config.js",
  "/src/config.js",
  "/src/consent.js",
  "/src/consentBanner.js",
  "/src/confidence.js",
  "/src/privacy.js",
  "/src/api.js",
  "/src/ui.js",
  "/src/scanner.js",
  "/src/verdict.js",
  "/src/history.js",
  "/src/alternatives.js",
  "/src/community.js",
  "/src/missing.js",
  "/src/profile.js",
  "/src/sanitize.js",
  "/src/env.js",
  "/src/report.js",
  "/src/account.js",
  "/src/submission.js",
  "/src/freescan.js",
  "/src/manualhelp.js",
  "/src/verdictcopy.js",
  "/lib/history.js",
  "/lib/share.js",
  "/lib/statuslabel.js",
  "/assets/manrope-latin.woff2",
  "/favicon-32.png",
  "/favicon.ico",
  "/icon-192.png",
  "/manifest.json",
  "/howitworks.html",
  "/modes.html",
  "/privacy.html",
  "/disclaimer.html",
  "/terms.html",
];

// Install: pre-cache app shell
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: "reload" }))))
  );
  self.skipWaiting();
});

// Activate: clean old caches (keep current app-shell and API caches)
self.addEventListener("activate", (event) => {
  const keep = new Set([CACHE_NAME, CACHE_API]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Store a verdict response stamped with the time it was cached. Response
// headers from the network are immutable, so a fresh Response is rebuilt.
async function putStampedApiResponse(request, response) {
  const cache = await caches.open(CACHE_API);
  const body = await response.blob();
  const headers = new Headers(response.headers);
  headers.set(CACHED_AT_HEADER, String(Date.now()));
  await cache.put(request, new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  }));
  // Evict oldest entries when over limit
  const keys = await cache.keys();
  if (keys.length > MAX_API_ENTRIES) {
    await Promise.all(
      keys.slice(0, keys.length - MAX_API_ENTRIES).map((k) => cache.delete(k))
    );
  }
}

// Only serve a cached verdict that is provably fresh. Anything older than
// API_MAX_AGE_MS — or with no age recorded at all — is deleted and reported as
// a network failure, which the app already surfaces as "couldn't reach the
// server" rather than as a verdict.
async function matchFreshApiResponse(request) {
  const cache = await caches.open(CACHE_API);
  const cached = await cache.match(request);
  if (!cached) return null;
  const ts = Number(cached.headers.get(CACHED_AT_HEADER) || 0);
  if (!ts || (Date.now() - ts) > API_MAX_AGE_MS) {
    // Undated entries were written by an earlier worker: their age is unknown,
    // and "unknown age" is not good enough for a dietary verdict.
    try { await cache.delete(request); } catch { /* best effort */ }
    return null;
  }
  return cached;
}

// Fetch: cache-first for app shell, network-first for API
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // API calls: network-first, cache verdict responses for offline.
  // Cached entries are evicted LRU-style once MAX_API_ENTRIES is exceeded, and
  // expire after API_MAX_AGE_MS.
  if (url.pathname.startsWith("/v1/")) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          // Cache successful verdict responses in the dedicated API cache
          if (response.ok && url.pathname.includes("/verdict")) {
            const clone = response.clone();
            putStampedApiResponse(event.request, clone).catch(() => {});
          }
          return response;
        })
        .catch(async () => (await matchFreshApiResponse(event.request)) || Response.error())
    );
    return;
  }

  // Page navigations: network-first so a fresh deploy is seen immediately;
  // fall back to the cached page (then the cached shell) only when offline.
  const isNavigation = event.request.mode === "navigate"
    || (event.request.method === "GET" && (event.request.headers.get("accept") || "").includes("text/html"));
  if (isNavigation && url.origin === self.location.origin) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
          }
          return response;
        })
        .catch(async () =>
          (await caches.match(event.request, { ignoreSearch: true }))
          || (await caches.match("/index.html"))
          || Response.error())
    );
    return;
  }

  // App shell & static assets: cache-first with background network update.
  // ignoreSearch lets versioned requests (e.g. app.js?v=4) match pre-cached /app.js.
  if (event.request.method === "GET" && url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true }).then((cached) => {
        const fetchPromise = fetch(event.request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        }).catch(() => cached);

        return cached || fetchPromise;
      })
    );
    return;
  }
});

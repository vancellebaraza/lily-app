/* global self, caches, URL, Request, fetch */
/**
 * Apptitude service worker. Hand-written on purpose: it keeps only files that are the same for
 * everyone (the build's static files, fonts, icons, the logo and the offline page).
 *
 * It never stores an API response, a signed-in page or anything with personal data: people share
 * phones. Page loads always go to the network; only when that fails does the offline page show.
 *
 * The version comes from the address it was registered with (/sw.js?v=<build id>), so every
 * deploy installs a new worker, which waits until the person chooses "Refresh".
 */

const PREFIX = "apptitude-";
const OFFLINE_URL = "/offline";

/** Public files with fixed names that are safe to keep for anyone. */
const BRAND_FILES = [
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
  "/favicon.ico",
  "/favicon-16.png",
  "/favicon-32.png",
  "/apptitude-logo.png",
  "/apptitude-logo.webp",
  "/apptitude-mark.png",
  "/apptitude-mark.webp",
  "/apptitude-logo-full.png",
  "/apptitude-logo-full.webp",
];

function cacheNameFor(scriptUrl) {
  const version = new URL(scriptUrl).searchParams.get("v") || "dev";
  return `${PREFIX}${version.replace(/[^\w.-]/g, "")}`;
}

/**
 * What to do with a request: "static" (cache first, keep a copy), "page" (network first, never
 * kept, offline page on failure) or "pass" (do not touch it; the browser handles it as usual).
 * Anything not named here passes: the API, page data (RSC), images from /_next/image, uploads.
 */
function ruleFor(request, origin) {
  if (request.method !== "GET") return "pass";
  const url = new URL(request.url);
  if (url.origin !== origin) return "pass";
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return "pass";
  if (request.mode === "navigate") return "page";
  // Page data for client-side navigation. It can hold the signed-in person's details.
  if (url.searchParams.has("_rsc") || request.headers.get("RSC") === "1") return "pass";
  if (url.search) return "pass";
  if (url.pathname.startsWith("/_next/static/")) return "static";
  if (BRAND_FILES.includes(url.pathname)) return "static";
  return "pass";
}

/** The offline page plus the build files it needs, so it still looks right with no network. */
async function precache(cacheName) {
  const cache = await caches.open(cacheName);
  const response = await fetch(new Request(OFFLINE_URL, { cache: "reload", credentials: "omit" }));
  if (!response.ok || response.redirected) throw new Error("The offline page could not be loaded.");
  const html = await response.clone().text();
  await cache.put(OFFLINE_URL, response);
  const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];
  // Best effort: a missing icon must not stop the worker from installing.
  await Promise.allSettled([...assets, ...BRAND_FILES].map((path) => cache.add(path)));
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") await cache.put(request, response.clone());
  return response;
}

async function networkFirstPage(request, cacheName) {
  try {
    return await fetch(request);
  } catch (error) {
    const cache = await caches.open(cacheName);
    const offline = await cache.match(OFFLINE_URL);
    if (offline) return offline;
    throw error;
  }
}

function start(scope) {
  const cacheName = cacheNameFor(scope.location.href);
  const origin = scope.location.origin;

  scope.addEventListener("install", (event) => {
    // No skipWaiting here: the new version waits until the person presses "Refresh".
    event.waitUntil(precache(cacheName));
  });

  scope.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        const names = await caches.keys();
        await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== cacheName).map((name) => caches.delete(name)));
        await scope.clients.claim();
      })(),
    );
  });

  scope.addEventListener("message", (event) => {
    if (event.data && event.data.type === "SKIP_WAITING") scope.skipWaiting();
  });

  scope.addEventListener("fetch", (event) => {
    const rule = ruleFor(event.request, origin);
    if (rule === "static") event.respondWith(cacheFirst(event.request, cacheName));
    else if (rule === "page") event.respondWith(networkFirstPage(event.request, cacheName));
  });
}

if (typeof module !== "undefined" && module.exports) {
  // Unit tests load this file in Node and call these directly.
  module.exports = { ruleFor, cacheNameFor, start, OFFLINE_URL, PREFIX };
} else {
  start(self);
}

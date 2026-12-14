// Lacquer's service worker. It does two jobs:
//
// 1. Cross-origin isolation. It makes the Stems and Master pages cross-origin isolated, which GitHub Pages' own headers
//    can't, so the stems model can use several CPU threads (SharedArrayBuffer). It adds the two headers that ask for
//    isolation to those pages and to the workers they start. Everything here is same-origin, so nothing the page loads
//    is blocked by them.
// 2. Offline use, for the installed app. On install it keeps a copy of the pages, scripts, styles and audio engine; other
//    files (ONNX Runtime, instrument samples) are kept the first time they're used. Pages and other unversioned files
//    come from the network when it answers, so a new release shows up at once, and from the copy when it doesn't. Files
//    under assets/ have a hash in their name, so the copy is always right for them and is used first. The stems models
//    are left alone: the Stems page keeps them in its own cache.
//
// The build (web/precache.ts) fills in BUILD with the file list and a version. In `npm run dev` it stays as below, and
// the worker only isolates.

const BUILD = { version: "dev", precache: [], assets: [] };

const HEADERS = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };
const PREFIX = "lacquer-app-";
const CACHE = PREFIX + BUILD.version;
const OFFLINE = BUILD.version !== "dev";
const ROOT = new URL("./", self.location.href);
const at = (path) => new URL(path, ROOT).href;
const ASSETS = new Set(BUILD.assets.map(at));

/** Keeps a copy of each file; one that fails is fetched again the first time it's used. */
async function install() {
  if (!OFFLINE) return;
  const cache = await caches.open(CACHE);
  await Promise.allSettled(BUILD.precache.map((path) => cache.add(at(path))));
}

/** Carries over the files the new release still uses (ONNX Runtime, samples), then drops the older copies. */
async function activate() {
  const cache = await caches.open(CACHE);
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue;
    const old = await caches.open(name);
    for (const request of await old.keys()) {
      if (!ASSETS.has(request.url) || (await cache.match(request))) continue;
      const response = await old.match(request);
      if (response) await cache.put(request, response);
    }
    await caches.delete(name);
  }
  await self.clients.claim();
}

self.addEventListener("install", (e) => e.waitUntil(install().then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(activate()));

const PAGES = ["/stems.html", "/master.html"];
const isIsolatedPage = (url) => PAGES.some((page) => new URL(url).pathname.endsWith(page));

function isolated(response) {
  if (response.type === "opaque" || response.status === 0) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** A worker started by the Stems or Master page, or by one of its workers (ONNX Runtime's threads). */
async function fromIsolated(clientId) {
  const client = clientId ? await self.clients.get(clientId) : undefined;
  return client !== undefined && (client.type === "worker" || isIsolatedPage(client.url));
}

async function needsIsolation(e) {
  const { request } = e;
  if (request.mode === "navigate") return isIsolatedPage(request.url);
  return request.destination === "worker" && fromIsolated(e.clientId);
}

/** The cache key: the address without its query, and a folder as its index.html. */
function key(url) {
  const u = new URL(url);
  u.search = "";
  u.hash = "";
  if (u.pathname.endsWith("/")) u.pathname += "index.html";
  return u.href;
}

async function fromNetwork(e, url) {
  const response = await fetch(e.request);
  if (OFFLINE && response.ok && response.type === "basic") {
    const copy = response.clone();
    e.waitUntil(caches.open(CACHE).then((cache) => cache.put(url, copy)));
  }
  return response;
}

async function fromCopy(url) {
  return OFFLINE ? caches.match(url, { cacheName: CACHE }) : undefined;
}

async function respond(e) {
  const url = key(e.request.url);
  const versioned = new URL(url).pathname.includes("/assets/");
  let response = versioned ? await fromCopy(url) : undefined;
  if (!response) {
    try {
      response = await fromNetwork(e, url);
    } catch (err) {
      response = await fromCopy(url);
      if (!response) throw err;
    }
  }
  return (await needsIsolation(e)) ? isolated(response) : response;
}

const isModel = (url) => url.pathname.includes("/stems/") && url.pathname.endsWith(".onnx");

self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || isModel(url)) return;
  if (request.headers.has("range")) return;
  if (!OFFLINE && !(request.mode === "navigate" || request.destination === "worker")) return;
  e.respondWith(respond(e));
});

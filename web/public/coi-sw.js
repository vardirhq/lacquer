// Makes the Stems and Master pages cross-origin isolated, which GitHub Pages' own headers can't, so the stems model
// can use several CPU threads (SharedArrayBuffer). It adds the two headers that ask for isolation to those pages and
// to the workers they start, and passes every other request through untouched. Everything here is same-origin, so nothing
// the page loads is blocked by them.

const HEADERS = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const PAGES = ["/stems.html", "/master.html"];
const isIsolatedPage = (url) => PAGES.some((page) => new URL(url).pathname.endsWith(page));

async function isolated(request) {
  const response = await fetch(request);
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

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate" && isIsolatedPage(request.url)) return e.respondWith(isolated(request));
  if (request.destination !== "worker") return;
  e.respondWith(fromIsolated(e.clientId).then((yes) => (yes ? isolated(request) : fetch(request))));
});

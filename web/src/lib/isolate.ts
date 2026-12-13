/**
 * Cross-origin isolation for a page, through the service worker in
 * public/coi-sw.js, since GitHub Pages can't send the headers itself. On the
 * first visit the worker is installed and the page reloads once; after that
 * every visit is isolated from the start.
 */

const RELOADED = "lacquer-coi-reloaded";

/**
 * Isolates the page if it isn't already. Resolves once there is nothing more
 * to do (or never, while reloading). `canReload` is asked just before the
 * reload, so a page that has started work can stay as it is.
 */
export async function isolate(canReload: () => boolean = () => true): Promise<void> {
  if (globalThis.crossOriginIsolated || !("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}coi-sw.js`);
    await navigator.serviceWorker.ready;
  } catch (err) {
    console.warn("Couldn't install the service worker; the CPU will use one thread.", err);
    return;
  }
  // Reload once; if the page still isn't isolated after that, carry on with one thread rather than loop.
  if (sessionStorage.getItem(RELOADED) || !canReload()) return;
  sessionStorage.setItem(RELOADED, "1");
  location.reload();
  await new Promise(() => {});
}

/**
 * Registers the service worker (public/coi-sw.js) on every page, so the site
 * keeps working offline and can be installed as an app. It waits for the page
 * to load, so its downloads don't compete with the page's own.
 */

export function registerOffline(): void {
  if (import.meta.env.DEV || !("serviceWorker" in navigator)) return;
  addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}coi-sw.js`).catch((err: unknown) => {
      console.warn("Couldn't install the service worker; the site won't work offline.", err);
    });
  });
}

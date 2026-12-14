/**
 * Keeps the screen on during long work (a split), where the browser allows it,
 * so a phone set down doesn't lock and pause the page. The browser lets go
 * when the page is hidden; it is asked again when the page shows.
 */

/** Asks for the screen to stay on. Call the returned function when the work ends. */
export function keepAwake(): () => void {
  const lock = navigator.wakeLock;
  if (!lock) return () => undefined;
  let on = true;
  let held: WakeLockSentinel | undefined;
  const take = () => {
    if (!on || document.visibilityState !== "visible") return;
    lock
      .request("screen")
      .then((sentinel) => {
        if (on) held = sentinel;
        else void sentinel.release();
      })
      .catch(() => undefined);
  };
  document.addEventListener("visibilitychange", take);
  take();
  return () => {
    on = false;
    document.removeEventListener("visibilitychange", take);
    void held?.release().catch(() => undefined);
    held = undefined;
  };
}

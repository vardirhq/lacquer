/** The installed app: after one visit, the pages work with no connection, and Master is still isolated. */
import assert from "node:assert/strict";

export default async function offline(page, { master, baseURL }) {
  const context = await page.context().browser().newContext({ baseURL, reducedMotion: "reduce" });
  const errors = [];
  try {
    const p = await context.newPage();
    p.on("pageerror", (err) => errors.push(err.message));
    await p.goto("/");
    await p.waitForFunction(
      // In control of the page means installed (with its copy of the site) and activated.
      () => navigator.serviceWorker.controller !== null,
      null,
      { timeout: 60_000 },
    );
    await context.setOffline(true);
    for (const [path, title] of [
      ["/studio.html", /Studio/],
      ["/analyze.html", /Analyzer/],
      ["/stems.html", /Stems/],
    ]) {
      await p.goto(path);
      assert.match(await p.title(), title);
    }
    await master(p);
    assert.equal(await p.evaluate(() => crossOriginIsolated), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

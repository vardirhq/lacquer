/** Simulate a quieter Balance mix without downloading the separation model. */
import assert from "node:assert/strict";

export default async function match(page, { master }) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    window.levels = [];
    Worker.prototype.postMessage = function (job, ...rest) {
      if (job.left && job.right) {
        if (window.levels.length) {
          for (const data of [job.left, job.right]) for (let i = 0; i < data.length; i++) data[i] *= 0.5;
        }
        const done = (event) => {
          if (event.data.type !== "done") return;
          const { input, output } = event.data.report;
          window.levels.push([input.integratedLufs, output.integratedLufs]);
          this.removeEventListener("message", done);
        };
        this.addEventListener("message", done);
      }
      return post.call(this, job, ...rest);
    };
  });
  await master(page);
  const before = await page.innerText("#loud-original-value");
  await page.evaluate(() => document.querySelector("[data-setting=width] button:not([aria-pressed=true])").click());
  await page.waitForFunction(() => window.levels.length === 2);
  const [[original], [adjusted, output]] = await page.evaluate(() => window.levels);
  assert.ok(original - adjusted > 5.9);
  const gain = Math.abs(output - original).toFixed(1);
  await page
    .locator("#match-note")
    .filter({ hasText: gain + " dB" })
    .waitFor();
  assert.equal(await page.innerText("#loud-original-value"), before);
}

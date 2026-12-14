/** Character, manual delivery and saved settings across the two mastering surfaces. */
import assert from "node:assert/strict";

const chip = (setting, value) => `[data-setting="${setting}"] [data-value="${value}"]`;
async function choose(page, setting, value) {
  await page.click(chip(setting, value));
  await page.waitForSelector("#version-tools:not([disabled])", { state: "attached" });
  assert.equal(await page.getAttribute(chip(setting, value), "aria-pressed"), "true");
}

export default async function character(page, { tone, studio }) {
  await page.goto("/master.html");
  await page.setInputFiles("#file", tone(440));
  await page.waitForSelector("#view-results");
  assert.match(await page.innerText("#summary"), /Balanced character/);
  assert.match(await page.innerText("#summary"), /Auto loudness/);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.locator("#adjust").evaluate((el) => el.scrollWidth <= el.clientWidth), String(width));
  }
  await choose(page, "target", -16);
  await choose(page, "character", 2);
  await choose(page, "dynamicEq", 0);
  await choose(page, "saturation", 1);
  assert.match(await page.innerText("#summary"), /harmonic saturation/);
  assert.doesNotMatch(await page.innerText("#summary"), /Dynamic EQ/);
  assert.equal(await page.getAttribute(chip("target", -16), "aria-pressed"), "true");
  await page.click("#versions summary");
  await page.fill("#version-name", "Punch");
  await page.click("#version-save");
  await page.click("#reset-auto");
  await page.waitForSelector('#version-tools:not([disabled])');
  await page.click('#version-list li[data-name="Punch"] [data-act=apply]');
  await page.waitForSelector('#version-tools:not([disabled])');
  assert.match(await page.innerText("#summary"), /Punchy character/);
  assert.match(await page.innerText("#summary"), /harmonic saturation/);
  await studio(page);
  await page.click("#export");
  await page.click("#export-master");
  await page.click('[data-character="0"]');
  await page.waitForSelector('[data-character="0"][aria-pressed=true]');
  await page.click('[data-style="3"]');
  await page.waitForSelector('[data-style="3"][aria-pressed=true]');
  assert.match(await page.innerText("#master-summary"), /Natural character/);
}
